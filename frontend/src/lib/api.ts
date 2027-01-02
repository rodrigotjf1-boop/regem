import { nomeDoAnexo } from './anexo-do-servidor';
import { baseDaApi } from './origem-api';
import { VERSAO_DA_TELA } from './versao-da-tela';
import type { MarcaDaFoto } from './marca-da-foto';
import type { CanalConferido, FotosDaLoja, RespostaDaConferencia, TipoConferido } from './conferencia-apps';
import type { RespostaDasTaxas } from './calculadora-preco';
import type { AberturasDaPagina, AvisoDoBanco, ConducaoDosAprovados } from './vagas-ficha';
import type { PinDaPagina, VistaDoLinkDoMister } from './mister-link';
import type { VistaDoRelatorioPublico } from './mister-relatorio';
import type { RepasseDa99 } from './banco-repasses';
import type { PedidoDeCancelamento } from './pedidos-de-cancelamento';
import type { CupomDoBalcao } from './cupons-do-balcao';
import type { AjustesDaLoja, AjustesDoTempo, RelatorioDaSombra, TempoAgora } from './tempo-estimado';
import type { CorpoDoRecebimento, ListaDoPix, PixRecebido, RespostaDoPix } from './pix-transferido';
import type { CamposDoTipo, ListaDeTipos, Sangria, SangriasDoPeriodo } from './sangrias';
import type { RecadoNaLoja } from './recado-da-entrega';
import type { Conferencia, RegraDaEscala, RegrasDaEscala } from './regras-da-escala';
import type { ModoDaMontagem, Montagem, PreparoDaMontagem, Publicacao } from './escala-montagem';
import type { EstadoDaConversa, FalaDaConversa, LeituraDaConversa } from './conversa-da-escala';
import type { CorpoDoDestilado, EntradaDoDestilado, SuspeitaDoDestilado } from './destilado';
import { ofertasNoFormato, type Oferta } from './oferta-ao-prestador';
import {
  camposDaConsulta,
  type AcertoDoEntregador,
  type AReceberDoPedido,
  type ConsultaDoRelatorio,
  type EntregadorParaDespacho,
  type RelatorioDePedidos,
  type RespostaDoDespachoDeVarios,
  type RespostaDoRecebimento,
  type ResumoDoAcerto,
} from './acerto-entregador';

// Base da API. Nuvem: NEXT_PUBLIC_API_URL (fixado no build). Edge
// (NEXT_PUBLIC_EDGE=1): cada loja tem IP proprio, entao a API fica no MESMO host
// que serviu o app (o que o cliente digitou: localhost / IP / regem.local), na
// porta do edge (default 3002). Resolve em runtime, no navegador. A regra mora em
// `origem-api.ts` — o tempo real (rt.ts) usa a mesma. As variáveis vão escritas por
// extenso: o Next só fixa no build o `process.env.NEXT_PUBLIC_…` literal.
export function apiBase(): string {
  return baseDaApi(
    {
      edge: process.env.NEXT_PUBLIC_EDGE,
      apiUrl: process.env.NEXT_PUBLIC_API_URL,
      portaApi: process.env.NEXT_PUBLIC_EDGE_API_PORT,
    },
    typeof window !== 'undefined' ? window.location : null,
  );
}

// Ping leve do servidor (status online/offline nos apps clientes). Público, sem
// auth e sem redirecionar — só diz se o servidor respondeu.
export async function pingServidor(): Promise<boolean> {
  try {
    const r = await fetch(`${apiBase()}/ping`, { cache: 'no-store' });
    return r.ok;
  } catch {
    return false;
  }
}

// O mesmo ping, medindo: respondeu? em quanto tempo? qual versão do servidor? Nunca lança. É o que o
// indicador "Servidor da loja" mostra (conexão PC ↔ servidor). Desiste em 8 s (o ciclo do indicador).
export async function medirServidor(): Promise<{ ok: boolean; ms: number | null; versao: string | null }> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const r = await fetch(`${apiBase()}/ping`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
    if (!r.ok) return { ok: false, ms: null, versao: null };
    const j = (await r.json().catch(() => null)) as { versao?: unknown } | null;
    return { ok: true, ms, versao: typeof j?.versao === 'string' ? j.versao : null };
  } catch {
    return { ok: false, ms: null, versao: null };
  }
}

const TOKEN_KEY = 'regen_token';
const ME_KEY = 'regem_me';

// Edge (LAN/HTTP): sessão por Bearer/localStorage. Nuvem: cookie httpOnly.
function ehEdge(): boolean {
  return process.env.NEXT_PUBLIC_EDGE === '1';
}

// JWT real (edge/Bearer e fallback). null no modo cookie (o token vive no cookie
// httpOnly, ilegível por JS). Usado p/ decodificar, montar o Bearer e o socket.
export function getJwt(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY);
}
// Presença de sessão ("estou logado?") — JWT real OU sessão por cookie (identidade
// guardada em regem_me). Mantém os 53 gates `if (!getToken())` valendo nos dois modos.
export function getToken(): string | null {
  return getJwt() ?? (lerMe() ? 'cookie' : null);
}
// persist=true (padrão): localStorage (sobrevive a fechar o navegador).
// persist=false: sessionStorage (cai ao fechar a aba) — "Manter conectado" off.
export function setToken(t: string, persist = true) {
  if (persist) {
    localStorage.setItem(TOKEN_KEY, t);
    sessionStorage.removeItem(TOKEN_KEY);
  } else {
    sessionStorage.setItem(TOKEN_KEY, t);
    localStorage.removeItem(TOKEN_KEY);
  }
}
export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  if (typeof window !== 'undefined') localStorage.removeItem(ME_KEY);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// Identidade guardada do /auth/me (modo cookie) — SÓ para gates de UI; NÃO é
// credencial (o token vive no cookie httpOnly). O servidor sempre reconfere o RBAC.
function lerMe(): any {
  if (typeof window === 'undefined') return null;
  try {
    return JSON.parse(localStorage.getItem(ME_KEY) || 'null');
  } catch {
    return null;
  }
}
export function guardarMe(me: any) {
  if (typeof window !== 'undefined') localStorage.setItem(ME_KEY, JSON.stringify(me));
}
// Payload de identidade: do JWT (Bearer/edge) OU do /auth/me guardado (nuvem/cookie).
function lerPayload(): any {
  const t = getJwt();
  if (t) {
    try {
      return JSON.parse(atob(t.split('.')[1] ?? ''));
    } catch {
      return null;
    }
  }
  return lerMe();
}

// Estabelece a sessão após login/register. Ponto único de costura da migração
// para cookie httpOnly.
//
// Edge: guarda o token (Bearer/localStorage), como sempre.
// Nuvem: SONDA /auth/me sem Bearer — se o cookie httpOnly funciona, NÃO guarda o
// token (fica só no cookie → XSS não rouba a sessão) e memoriza a identidade p/ os
// gates de UI. Se o cookie falhar (config), cai no Bearer — AUTO-PROTEGIDO, sem
// risco de lockout: só entra em cookie-only quando o cookie comprovadamente vai.
export async function estabelecerSessao(token: string, persist = true): Promise<void> {
  if (ehEdge()) {
    setToken(token, persist);
    return;
  }
  try {
    const r = await fetch(`${apiBase()}/auth/me`, { credentials: 'include', cache: 'no-store' });
    if (r.ok) {
      clearToken(); // token só no cookie httpOnly
      guardarMe(await r.json());
      return;
    }
  } catch {
    /* cai no fallback Bearer */
  }
  setToken(token, persist);
}

// Logout: pede ao servidor para ENCERRAR a sessão (R3-01, mig 457) — na nuvem, a do
// cookie httpOnly (que ele também apaga: o JS não consegue); no servidor da loja (e no
// fallback Bearer), a do token guardado, que vai no cabeçalho. Sem isso, uma cópia do
// cookie ou do token feita antes seguia valendo até vencer (12 h). Sempre limpa o estado
// local. Idempotente.
export async function sair(): Promise<void> {
  const jwt = getJwt();
  try {
    await fetch(`${apiBase()}/auth/logout`, {
      method: 'POST',
      credentials: ehEdge() ? 'omit' : 'include',
      headers: jwt ? { Authorization: `Bearer ${jwt}` } : undefined,
    });
  } catch {
    /* sem rede: limpa local mesmo assim */
  }
  clearToken();
}

// Unidade selecionada no seletor global (preferência de visão, não dado de negócio).
// null / 'todas' = ver a rede inteira. O servidor reconfere o RBAC (execução é travada
// na própria unidade e ignora isto). Notifica a UI via evento para o dropdown reagir.
const UNIDADE_KEY = 'regen_unidade_atual';
export function getUnidadeAtual(): string | null {
  if (typeof window === 'undefined') return null;
  const v = localStorage.getItem(UNIDADE_KEY);
  return v && v !== 'todas' ? v : null;
}
export function setUnidadeAtual(id: string | null) {
  if (typeof window === 'undefined') return;
  if (id) localStorage.setItem(UNIDADE_KEY, id);
  else localStorage.removeItem(UNIDADE_KEY);
  window.dispatchEvent(new Event('regem:unidade'));
}

// Workspace desta LOJA neste PC (Fase 2): qual empresa/unidade este computador
// atende. Identidade da máquina, não dado de negócio — por isso localStorage.
// Com ele a tela de entrada deixa de ser "o login de todas as empresas do
// Regem" e passa a ser a da loja, com login por apelido para quem não tem e-mail.
export type Workspace = {
  tenantId: string;
  nome: string;
  logo?: string | null;
  unidadeId?: string | null;
  unidadeNome?: string | null;
  modulos?: string[];
};
const WORKSPACE_KEY = 'regem_workspace';
export function getWorkspace(): Workspace | null {
  if (typeof window === 'undefined') return null;
  try {
    return JSON.parse(localStorage.getItem(WORKSPACE_KEY) || 'null');
  } catch {
    return null;
  }
}
export function setWorkspace(w: Workspace | null) {
  if (typeof window === 'undefined') return;
  if (w) localStorage.setItem(WORKSPACE_KEY, JSON.stringify(w));
  else localStorage.removeItem(WORKSPACE_KEY);
  window.dispatchEvent(new Event('regem:workspace'));
}

// Terminal de PDV pareado NESTE PC (identidade da máquina, não dado de negócio).
// Guarda { id, nome, segredo } no localStorage; o `req()` manda id + segredo nos
// headers. O id diz QUEM é o PC, o segredo PROVA — sem ele qualquer usuário
// logado trocaria o id no navegador e assumiria o caixa de outro terminal.
const TERMINAL_KEY = 'regem_terminal';
function lerTerminal(): { id: string; nome: string; segredo?: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    return JSON.parse(localStorage.getItem(TERMINAL_KEY) || 'null');
  } catch {
    return null;
  }
}
export function getTerminalAtual(): string | null {
  return lerTerminal()?.id ?? null;
}
export function getTerminalNome(): string | null {
  return lerTerminal()?.nome ?? null;
}
export function getTerminalSegredo(): string | null {
  return lerTerminal()?.segredo ?? null;
}
export function setTerminalAtual(id: string, nome: string, segredo?: string) {
  if (typeof window === 'undefined') return;
  // Preserva o segredo já pareado quando a chamada só atualiza id/nome.
  const atual = lerTerminal();
  const seg = segredo ?? (atual?.id === id ? atual?.segredo : undefined);
  localStorage.setItem(TERMINAL_KEY, JSON.stringify({ id, nome, segredo: seg }));
  suspensao = null;
  window.dispatchEvent(new Event('regem:terminal'));
}
export function clearTerminal() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TERMINAL_KEY);
  suspensao = null;
  window.dispatchEvent(new Event('regem:terminal'));
}

// PAREAR SEM REINSTALAR (pedido do dono de 22/10/2026). O servidor diz POR QUE recusou o terminal (`code`): só a
// REVOGAÇÃO faz este PC esquecer o pareamento. "Não reconhecido" (o servidor recém-reinstalado ainda trazendo o cadastro
// da nuvem — com o MESMO segredo — ou o terminal pareado de novo noutro PC) e "carregando a loja" SUSPENDEM o envio do
// terminal por 30 s: as outras telas seguem sem ele, o PDV mostra "Reconhecendo este caixa" (terminal-gate) e volta
// sozinho quando o servidor o reconhece. Antes, qualquer 403 apagava o pareamento e o caixa pedia código depois de toda
// reinstalação do servidor. Estado da aba (não é dado de negócio): some ao recarregar, e a próxima chamada reconfere.
export type SuspensaoDoTerminal = { ate: number; code: 'TERMINAL_NAO_RECONHECIDO' | 'LOJA_CARREGANDO'; message: string };
const SUSPENSAO_MS = 30_000;

/** Uma integração que usa o cardápio, como o servidor a descreve ("Publicar nas integrações"). */
export type LinhaIntegracao = {
  chave: string;
  rotulo: string;
  modo: 'automatico' | 'ao_publicar';
  tom: 'ok' | 'atencao' | 'problema' | 'neutro';
  frase: string;
  detalhes?: string[];
  /** Só na resposta do "Publicar": o que este clique fez naquele destino (INT-R4-13). */
  publicacao?: 'feita' | 'falhou' | 'sem_confirmacao';
};
export type SituacaoIntegracoes = { linhas: LinhaIntegracao[]; podePublicar: boolean; semConexao: boolean };
let suspensao: SuspensaoDoTerminal | null = null;
/** O servidor ainda não reconheceu este terminal (até a próxima resposta boa com ele). */
export function terminalSuspenso(): SuspensaoDoTerminal | null {
  return suspensao;
}
/** "Tentar agora": a próxima chamada já leva o terminal (sem esperar os 30 s). */
export function tentarTerminalAgora() {
  if (suspensao) suspensao = { ...suspensao, ate: 0 };
}
const enviarTerminal = () => !suspensao || Date.now() >= suspensao.ate;

// Categoria da hierarquia (gates de UI). Do JWT (edge) ou do /auth/me (cookie).
export function getCategoria(): string | null {
  return lerPayload()?.cat ?? null;
}

// Nome do responsável logado (menu inferior).
export function getNome(): string | null {
  return lerPayload()?.nome ?? null;
}

// Rótulo da função do responsável (ex.: "Gerente").
export function getFuncaoNome(): string | null {
  return lerPayload()?.func ?? null;
}

// Permissões do perfil de acesso (`perm`). Gates de UI apenas — a trava real é no
// servidor. Ausente (token antigo / sem sessão) = objeto vazio.
export function getPermissoes(): any {
  // Sessão de SUPORTE: o token traz `cat` mas NÃO `perm` (imposto pelo servidor, por
  // segurança). Cai no /auth/me cacheado (lerMe), que devolve o pacote real do servidor
  // — senão todo gate de UII (menu, podePerm) bloquearia o suporte indevidamente.
  const p = lerPayload()?.perm;
  if (p && Object.keys(p).length) return p;
  return lerMe()?.perm ?? p ?? {};
}

// Atalho: o perfil pode ver valores financeiros (R$)?
export function podeVerFinanceiro(): boolean {
  return !!getPermissoes()?.ver_financeiro;
}

// Unidade FIXA do usuário (`uni`): execução/gerente de loja ficam travados nela e
// não veem o seletor. Presidente/C&O = null (escolhe a unidade).
export function getUnidadeFixa(): string | null {
  return lerPayload()?.uni ?? null;
}

// Atalho: permissão de ação por módulo (ex.: podePerm('estoque','criar')).
export function podePerm(modulo: string, acao?: string): boolean {
  const p = getPermissoes()?.[modulo];
  if (acao) return !!p?.[acao];
  return !!p;
}

// Ordem das telas = ordem do menu (NAV em app-shell/shell.tsx). Cada rota tem a
// permissão que a libera. Mantido em sincronia com o menu à mão — é a lista de
// "aterrissagem": a rota inicial de quem não é gestor é a PRIMEIRA daqui que o
// perfil pode ver. (Omite /loja por ser só-presidente — presidente já vai pro
// painel — e os itens só de submenu de configuração, que não são aterrissagem.)
const ROTAS_MENU: { href: string; perm: string }[] = [
  { href: '/painel', perm: 'dashboard' },
  { href: '/pdv', perm: 'pdv' },
  { href: '/pdv/retirada', perm: 'delivery' }, // a do menu e a das rotas do servidor (ERR-1884)
  { href: '/mesas', perm: 'mesas' },
  { href: '/cupons', perm: 'cupons' },
  { href: '/delivery', perm: 'delivery' },
  { href: '/pedidos', perm: 'pedidos' },
  { href: '/meu-dia', perm: 'meu_dia' },
  { href: '/ordens-producao', perm: 'producao_kds' },
  { href: '/kds/alertas', perm: 'producao_kds' },
  { href: '/manutencao', perm: 'manutencao' },
  { href: '/escala', perm: 'escalas' },
  { href: '/operacao', perm: 'estoque' },
  { href: '/docs', perm: 'checklist' },
  { href: '/mural', perm: 'mural' },
  { href: '/formas-pagamento', perm: 'formas_pagamento' },
  { href: '/cadastros', perm: 'cadastros' },
  { href: '/pessoas', perm: 'ponto_gerencial' },
  { href: '/unidades', perm: 'unidades' },
  { href: '/caixa/fechamentos', perm: 'turnos' },
  { href: '/relatorios', perm: 'relatorios_vendas' },
  { href: '/noticias-do-ramo', perm: 'noticias_ramo' },
  { href: '/auditoria', perm: 'auditoria' },
  { href: '/diretoria', perm: 'visao_co' },
];

// Permissão visível? Chaves CRUD (estoque/escalas/ponto) guardam objeto — vale o
// `.ver`; chaves bool valem o próprio valor.
function permVisivel(perm: string, perms: any): boolean {
  const v = perms?.[perm];
  return v && typeof v === 'object' ? !!v.ver : !!v;
}

// Rota inicial por perfil: presidente/gerente têm dashboard; os demais caem na
// PRIMEIRA opção do menu que o perfil pode ver (ex.: atendente de execução → PDV).
// Antes ia sempre pra /meu-dia, que execução nem tem permissão — dava tela de
// erro (403 ao carregar as tarefas). Fallback final: /meu-dia.
export function rotaInicial(cat?: string | null): string {
  if (cat === 'presidente' || cat === 'gerente') return '/painel';
  const perms = getPermissoes();
  return ROTAS_MENU.find((r) => permVisivel(r.perm, perms))?.href ?? '/meu-dia';
}

// Sessão expirada/inválida: limpa o token e manda pro login com aviso amigável.
function sessaoExpirou() {
  clearToken();
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/entrar')) {
    window.location.href = '/entrar?expirada=1';
  }
}

/** A devolução do caso "Devolver R$ X no Pix" (o mesmo formato do `DevolucaoDoCaso` do servidor). */
export type DevolucaoDoCaso = {
  id: string;
  pedidoId: string;
  numero: string | null;
  descricao: string;
  valor: number;
  provedor: string;
  nomeDoBanco: string;
  pagamento: string | null;
  situacao: 'pendente' | 'processando' | 'feito' | 'falhou';
  erro: string | null;
  bancoLe: boolean;
  /** null = "Tentar de novo pelo Regem" vale; senão, por que não. */
  semTentarDeNovo: string | null;
};
/** O que o banco mostrou na conferência do caso (`jaSaiu` null = não deu para ler). */
export type LeituraDoBancoDaDevolucao = {
  lido: boolean;
  devolvidoNoPagamento: number | null;
  esperado: number;
  jaSaiu: boolean | null;
  motivo: string | null;
};

// Erro tipado da API — carrega status/code/requestId do envelope do backend (Bloco 1 do
// tratamento de erros). ESTENDE Error de propósito: o código existente que lê `.message`
// (e faz `e instanceof Error`) continua valendo; código novo pode reagir por `.code`
// (ex.: 'RBAC_PERMISSION_DENIED', 'AUTH_TOKEN_EXPIRED') e exibir o requestId no suporte.
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;
  readonly requestId?: string;
  constructor(opts: { status: number; message: string; code?: string; details?: unknown; requestId?: string }) {
    super(opts.message);
    this.name = 'ApiError';
    this.status = opts.status;
    this.code = opts.code;
    this.details = opts.details;
    this.requestId = opts.requestId;
  }
}

/** Os dados pessoais do colaborador (mig 576), como o servidor devolve: o CPF só com os dígitos; o sexo do eSocial. */
export type DadosPessoaisDoColaborador = {
  cpf: string | null;
  sexo: 'M' | 'F' | null;
  dataNascimento: string | null;
  /** O sinal da escala (mig 577; CLT, art. 386): a folga num domingo pelo menos 1 vez a cada 2 semanas. */
  domingoQuinzenal: boolean;
};
/** O que o PUT leva: só os campos que mudaram — ausente mantém, `null` apaga. */
export type MudancaDosDadosPessoais = { cpf?: string | null; sexo?: 'M' | 'F' | null; dataNascimento?: string | null };
/** O sinal de uma pessoa que a escala confere (mig 577). */
// `menor18` e `admissaoPendente` (mig 582, frente 2 da contratação): a marca "Menor de 18" (o turno entre 22h e 5h é barrado)
// e a admissão pelo Regem ainda não terminada (a alocação é barrada). O servidor sem a 582 não manda: falso.
// `domingoQuinzenal` só vem para quem gera a escala (presidente ou `escalas.criar`): ele diz o sexo da pessoa, e a supervisão
// que só vê a Escala recebe as marcas sem ele (ausente = falso).
export type RegraDaPessoaNaEscala = { colaboradorId: string; domingoQuinzenal?: boolean; menor18?: boolean; admissaoPendente?: boolean };

/** Com que frase o servidor cobre toda falha inesperada. Ela não diz nada a quem lê: vale a de quem chamou (ERR-2093, `check:falha-de-dentro`). */
export const FALHA_DE_DENTRO = 'Ocorreu um erro interno.';
// Mensagem amigável para o usuário a partir de qualquer erro capturado — centraliza o padrão
// `e instanceof Error ? e.message : '...'` repetido pelas telas. Código novo: `toast.error(handleApiError(e))`.
export function handleApiError(e: unknown, fallback = 'Não foi possível concluir. Tente de novo.'): string {
  if (e instanceof Error && e.message !== FALHA_DE_DENTRO) return e.message || fallback;
  return fallback;
}

// Relatório pedindo o TOTAL de todas as lojas em vez da loja em uso (a opção "Somar todas as
// lojas"). Só vale para quem vê a rede: o servidor ignora o cabeçalho para quem é de uma loja.
const daRede = (todas?: boolean): RequestInit => (todas ? { headers: { 'X-Unidade-Id': 'todas' } } : {});
/** O período do desempenho do atendente na consulta: o atalho, ou "pers" com o início e o fim. */
const consultaDoDesempenho = (p: { periodo: string; de?: string; ate?: string }) => {
  const c = new URLSearchParams({ periodo: p.periodo });
  if (p.periodo === 'pers' && p.de && p.ate) {
    c.set('de', p.de);
    c.set('ate', p.ate);
  }
  return c;
};

/** O KDS aberto pelo token do aparelho: o nome do cadastro e o IP com que ele chegou ao servidor (`null` se não deu). */
/**
 * A lista da PERDA no cancelamento, como a API recebe (`perdaItens`, `itens`): o item da venda inteiro (`quantidade`, ou
 * nada = todas as unidades) ou só PARTES dele (pedido do dono, 06/12/2026: "o trio: tem momentos que a perda é somente a
 * batata"). Na parte, `quantidade` = em quantas unidades do item ela se perdeu. Nunca as duas coisas no mesmo item.
 */
export type ItemDaPerdaMarcado = {
  comandaItemId: string;
  quantidade?: number;
  partes?: { chave: string; quantidade?: number }[];
};
/** Uma parte do item (o lanche, a batata, a bebida do trio): `quantidade` = o total da linha; `baixa` = sai do estoque. */
export type ParteDoItemDaPerda = { chave: string; descricao: string; quantidade: number; baixa: boolean };
/** Um item da venda com as partes; `soInteiro` = o motivo de só dar para marcar o item inteiro. */
export type ItemComPartesDaPerda = {
  id: string;
  descricao: string;
  quantidade: number;
  partes: ParteDoItemDaPerda[];
  soInteiro: string | null;
};

export type AparelhoDoKds = { nome: string; ip: string | null };
/**
 * A resposta da fila do aparelho traz também QUAL KDS ele é (`id`, KDS-R1-11) — a tela filtra os alertas por ele — e os tipos
 * de aviso que esse KDS recebe (`avisos`, KDS-R1-49; ausente = servidor antigo).
 */
export type AparelhoDaFila = AparelhoDoKds & { id?: string; abertura?: unknown; avisos?: unknown };

// O KDS FÍSICO pelo token do aparelho (`/kds?token=…`, TV box da cozinha — 16/11/2026): sem pessoa logada, sem cookie, o
// token em `X-Device-Token`. Fora do `req` de propósito: o 401 daqui é o aparelho revogado, não "sessão expirada" — não
// pode mandar a tela da cozinha para o login.
/**
 * Chamadas demais (429 — o limite do servidor é por rede): o texto cru do servidor ("ThrottlerException: Too Many
 * Requests") ia direto para a tela (ERR-514, 17/11/2026). Agora a frase em português; quem lê sozinho tenta na próxima volta.
 */
export const MSG_MUITAS_CHAMADAS = 'O servidor recebeu chamadas demais desta rede agora. Tento de novo em instantes.';
const muitasChamadas = () => new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });

async function reqAparelho(path: string, tokenAparelho: string, options: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      ...options,
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', 'X-Device-Token': tokenAparelho, ...(options.headers || {}) },
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' });
  }
  const corpo: any = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 429) throw muitasChamadas();
  if (!res.ok) {
    const msg = Array.isArray(corpo?.message) ? corpo.message.join(' ') : corpo?.message;
    throw new ApiError({ status: res.status, code: corpo?.code, message: String(msg || 'Não foi possível concluir. Tente de novo.') });
  }
  return corpo;
}

async function req(path: string, options: RequestInit = {}) {
  const token = getJwt(); // Bearer só quando há JWT real; no modo cookie vai o cookie
  // Terminal suspenso (o servidor ainda não o reconheceu): esta chamada vai sem ele — ver `terminalSuspenso`.
  const comTerminal = !!getTerminalAtual() && enviarTerminal();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      ...options,
      // Nuvem: manda o cookie httpOnly (a sessão vive nele quando não há Bearer).
      // Edge: CORS '*' NÃO aceita credenciais → same-origin, sessão via Bearer.
      credentials: ehEdge() ? 'same-origin' : 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
        ...(comTerminal ? { 'X-Terminal-Id': getTerminalAtual() as string } : {}),
        ...(comTerminal && getTerminalSegredo() ? { 'X-Terminal-Secret': getTerminalSegredo() as string } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    // Erro de REDE (offline, DNS, CORS) — distinto de erro de API (status 0).
    throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' });
  }
  // Na entrada, 401 é a senha errada, não uma sessão que acabou: a tela diz o motivo do servidor (ERR-1836).
  if (res.status === 401 && path !== '/auth/login') {
    sessaoExpirou();
    throw new ApiError({ status: 401, code: 'AUTH_UNAUTHENTICATED', message: 'Sessão expirada. Entre novamente.' });
  }
  if (res.status === 429) throw muitasChamadas();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as any);
    // Self-heal do terminal FANTASMA: um pareamento revogado/removido (ex.: após
    // reinstalar o edge) fazia o servidor devolver 403 e travava TODAS as páginas
    // (Cadastros, dashboard), não só o PDV. Ao detectar esse 403 de terminal,
    // limpamos o pareamento e refazemos a chamada UMA vez sem o header — o app se
    // recupera sozinho; o PDV volta a pedir o pareamento pela terminal-gate.
    // Sem risco de loop: clearTerminal() zera getTerminalAtual(), então o retry
    // não manda X-Terminal-Id e a guarda (getTerminalAtual()) não dispara de novo.
    // Parear sem reinstalar: só a revogação apaga (o servidor antigo, sem os códigos, segue pela mensagem).
    const codigoTerminal = String(body.code || '');
    const deTerminalNovo = codigoTerminal === 'TERMINAL_NAO_RECONHECIDO' || codigoTerminal === 'LOJA_CARREGANDO';
    if (
      comTerminal &&
      res.status === 403 &&
      (codigoTerminal === 'TERMINAL_REVOGADO' || (!deTerminalNovo && /paread|revogad/i.test(String(body.message || ''))))
    ) {
      clearTerminal();
      return req(path, options);
    }
    if (comTerminal && ((res.status === 403 && codigoTerminal === 'TERMINAL_NAO_RECONHECIDO') || (res.status === 409 && codigoTerminal === 'LOJA_CARREGANDO'))) {
      suspensao = { ate: Date.now() + SUSPENSAO_MS, code: codigoTerminal as SuspensaoDoTerminal['code'], message: String(body.message || '') };
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('regem:terminal'));
      // Consulta e o aviso de presença seguem sem o terminal; a ESCRITA não (uma venda não sai sem o caixa).
      const metodo = String(options.method || 'GET').toUpperCase();
      if (metodo === 'GET' || metodo === 'HEAD' || path === '/edge/presenca') return req(path, options);
    }
    const msg = Array.isArray(body.message) ? body.message.join('; ') : body.message;
    throw new ApiError({
      status: res.status,
      message: msg || `Erro ${res.status}`,
      code: body.code,
      details: body.details,
      requestId: body.requestId,
    });
  }
  // O servidor voltou a reconhecer o terminal: acaba a suspensão (o PDV sai do "Reconhecendo este caixa").
  if (comTerminal && suspensao) {
    suspensao = null;
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('regem:terminal'));
  }
  return res.status === 204 ? null : res.json();
}

// Chamada PÚBLICA (sem login, sem redirecionar em 401) — cardápio por QR.
async function pub(path: string, options: RequestInit = {}) {
  const res = await fetch(`${apiBase()}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (res.status === 429) throw muitasChamadas();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as any);
    const msg = Array.isArray(body.message) ? body.message.join('; ') : body.message;
    throw new ApiError({
      status: res.status,
      message: msg || `Erro ${res.status}`,
      code: body.code,
      details: body.details,
      requestId: body.requestId,
    });
  }
  return res.status === 204 ? null : res.json();
}

// ===== Console da DISTRIBUIÇÃO (realm de auth SEPARADO das lojas) =====
const DIST_TOKEN_KEY = 'regem_dist_token';
export function getDistToken() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(DIST_TOKEN_KEY);
}
export function setDistToken(t: string) {
  if (typeof window !== 'undefined') localStorage.setItem(DIST_TOKEN_KEY, t);
}
export function clearDistToken() {
  if (typeof window !== 'undefined') localStorage.removeItem(DIST_TOKEN_KEY);
}
export function getDistPerfil(): string | null {
  const t = getDistToken();
  if (!t) return null;
  try {
    return JSON.parse(atob(t.split('.')[1] ?? '')).perfil ?? null;
  } catch {
    return null;
  }
}
// `tokenProprio`: o token do cadastro do segundo fator no primeiro acesso (AG0, A22) — usado só nas duas chamadas do cadastro,
// nunca guardado como a sessão do console. O erro leva o `status` (a tela separa "o tempo acabou" de "código errado").
async function distReq(path: string, options: RequestInit = {}, tokenProprio?: string) {
  const token = tokenProprio ?? getDistToken();
  const res = await fetch(`${apiBase()}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as any);
    throw Object.assign(new Error(body.message || `Erro ${res.status}`), { status: res.status });
  }
  return res.status === 204 ? null : res.json();
}
// Envio de arquivos ao console da distribuição (multipart): sem Content-Type — o navegador põe o
// boundary. Mesmo token e mesmo tratamento de erro do `distReq`.
async function distUpload(path: string, arquivos: File[], campo = 'arquivos') {
  const token = getDistToken();
  const form = new FormData();
  for (const f of arquivos) form.append(campo, f);
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
  } catch {
    throw new Error('Sem conexão com o servidor. Verifique a internet.');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as any);
    throw new Error(body.message || `Erro ${res.status}`);
  }
  return res.json();
}
export const distApi = {
  login: (email: string, senha: string, codigo?: string) =>
    distReq('/distribuicao/login', { method: 'POST', body: JSON.stringify({ email, senha, codigo }) }),
  // MFA (F9.5)
  mfaIniciar: () => distReq('/distribuicao/mfa/iniciar', { method: 'POST', body: '{}' }),
  mfaConfirmar: (codigo: string) =>
    distReq('/distribuicao/mfa/confirmar', { method: 'POST', body: JSON.stringify({ codigo }) }),
  // O segundo fator é obrigatório (AG0, A22): no primeiro acesso, a senha certa devolve o token do cadastro, que só abre estas
  // duas chamadas; o código confirmado devolve a sessão do console (`access_token`).
  mfaIniciarNoCadastro: (tokenDoCadastro: string) =>
    distReq('/distribuicao/mfa/iniciar', { method: 'POST', body: '{}' }, tokenDoCadastro),
  mfaConfirmarNoCadastro: (tokenDoCadastro: string, codigo: string) =>
    distReq('/distribuicao/mfa/confirmar', { method: 'POST', body: JSON.stringify({ codigo }) }, tokenDoCadastro),
  me: () => distReq('/distribuicao/me'),
  usuarios: () => distReq('/distribuicao/usuarios'),
  criarUsuario: (dto: any) =>
    distReq('/distribuicao/usuarios', { method: 'POST', body: JSON.stringify(dto) }),
  auditoria: () => distReq('/distribuicao/auditoria'),
  frota: () => distReq('/distribuicao/frota'),
  // F3b — trava de instalação (anti-clone): liga/desliga por loja.
  trava: (tenantId: string, ativo: boolean, metodo = 'email') =>
    distReq(`/distribuicao/licencas/${tenantId}/trava`, { method: 'POST', body: JSON.stringify({ ativo, metodo }) }),
  // Desvincula a máquina desta loja (escape do "equipamento já vinculado a outra empresa").
  liberarMaquina: (tenantId: string) =>
    distReq(`/distribuicao/licencas/${tenantId}/liberar-maquina`, { method: 'POST', body: '{}' }),
  // F9 — inicia/encerra acesso de suporte a uma loja (retorna o token de suporte).
  suporteIniciar: (tenantId: string, motivo?: string) =>
    distReq('/distribuicao/suporte/iniciar', { method: 'POST', body: JSON.stringify({ tenantId, motivo }) }),
  suporteEncerrar: (sessaoId: string) =>
    distReq('/distribuicao/suporte/encerrar', { method: 'POST', body: JSON.stringify({ sessaoId }) }),
  telemetria: () => distReq('/distribuicao/telemetria'),
  resolverTelemetria: (id: string) =>
    distReq(`/distribuicao/telemetria/${id}/resolver`, { method: 'POST', body: '{}' }),
  licencas: () => distReq('/distribuicao/licencas'),
  revogarLicenca: (tenantId: string) =>
    distReq(`/distribuicao/licencas/${tenantId}/revogar`, { method: 'POST', body: '{}' }),
  liberarLicenca: (tenantId: string, dias = 30) =>
    distReq(`/distribuicao/licencas/${tenantId}/liberar`, { method: 'POST', body: JSON.stringify({ dias }) }),
  mudarPlano: (tenantId: string, plano: string) =>
    distReq(`/distribuicao/licencas/${tenantId}/plano`, { method: 'POST', body: JSON.stringify({ plano }) }),
  rollbackRemoto: (tenantId: string) =>
    distReq(`/distribuicao/licencas/${tenantId}/rollback`, { method: 'POST', body: '{}' }),
  releases: () => distReq('/distribuicao/releases'),
  // Tabela do IBPT (Lei 12.741): situação por UF e envio do ZIP/CSV baixado no site do IBPT.
  ibpt: () => distReq('/distribuicao/ibpt'),
  enviarIbpt: (arquivos: File[]) => distUpload('/distribuicao/ibpt', arquivos),
  publicarRelease: (dto: any) =>
    distReq('/distribuicao/releases', { method: 'POST', body: JSON.stringify(dto) }),
  // Distribuição escalonada: { percentual?, lojasPiloto?, pausado?, recolhido? } (ausente mantém).
  ajustarRelease: (id: string, dto: any) =>
    distReq(`/distribuicao/releases/${id}/distribuicao`, { method: 'POST', body: JSON.stringify(dto) }),
  // Pedidos de integração (loja pede token → distribuição conecta no portal do canal)
  pedidosIntegracao: () => distReq('/distribuicao/pedidos-integracao'),
  resolverPedidoIntegracao: (
    id: string,
    acao: 'conectado' | 'recusado' | 'removido',
    dados?: { merchantId?: string },
  ) =>
    distReq(`/distribuicao/pedidos-integracao/${id}/resolver`, {
      method: 'POST',
      body: JSON.stringify({ acao, ...(dados ?? {}) }),
    }),
  // O que a porta das sugestões ao Mister recusou (mig 671) — só Diretoria, só contagens.
  sugestoesRecusadas: () => distReq('/distribuicao/integracoes/sugestoes-recusadas'),
  // Tokens de integração (trilha C; RegemCast — mig 302) — só Diretoria. A emissão devolve o token
  // UMA vez. Liame: por loja; RegemCast: da empresa inteira (sem `unidadeId`).
  tokensIntegracao: (tenantId: string) =>
    distReq(`/distribuicao/integracoes/tokens?tenantId=${encodeURIComponent(tenantId)}`),
  emitirTokenIntegracao: (dto: {
    tenantId: string;
    cliente: string;
    unidadeId?: string;
    autorizadoPor: string;
    escopos: string[];
    evidencia: string;
  }) => distReq('/distribuicao/integracoes/tokens', { method: 'POST', body: JSON.stringify(dto) }),
  revogarTokenIntegracao: (id: string, motivo: string) =>
    distReq(`/distribuicao/integracoes/tokens/${id}/revogar`, { method: 'POST', body: JSON.stringify({ motivo }) }),
  // iFood pelo Orzuni (mig 370) — só Diretoria. A chave `orz_live_` vai UMA vez e não volta; o segredo da ligação
  // fica cifrado na nuvem e nunca aparece.
  orzuniPainel: (tenantId: string) => distReq(`/distribuicao/orzuni?tenantId=${encodeURIComponent(tenantId)}`),
  orzuniRegistrar: (dto: { tenantId: string; unidadeId: string; chave: string }) =>
    distReq('/distribuicao/orzuni/ligacoes', { method: 'POST', body: JSON.stringify(dto) }),
  orzuniRevogar: (id: string, motivo: string) =>
    distReq(`/distribuicao/orzuni/ligacoes/${id}/revogar`, { method: 'POST', body: JSON.stringify({ motivo }) }),
  orzuniLiberacao: (tenantId: string, ligar: boolean) =>
    distReq('/distribuicao/orzuni/liberacao', { method: 'POST', body: JSON.stringify({ tenantId, ligar }) }),
  // Preço e pausa na 99 (R3 F2; mig 401): o direito da empresa, ligado só com os servidores de loja na versão certa.
  precosNa99Painel: (tenantId: string) => distReq(`/distribuicao/precos-na-99?tenantId=${encodeURIComponent(tenantId)}`),
  precosNa99Liberacao: (tenantId: string, ligar: boolean) =>
    distReq('/distribuicao/precos-na-99/liberacao', { method: 'POST', body: JSON.stringify({ tenantId, ligar }) }),
  // Conferir com os apps (R3 F4a; mig 405): o direito da empresa (nasce desligado) e a última leitura de cada loja.
  conferirAppsPainel: (tenantId: string) => distReq(`/distribuicao/conferir-apps?tenantId=${encodeURIComponent(tenantId)}`),
  conferirAppsLiberacao: (tenantId: string, ligar: boolean) =>
    distReq('/distribuicao/conferir-apps/liberacao', { method: 'POST', body: JSON.stringify({ tenantId, ligar }) }),
  // O Mister (mig 417): o número de WhatsApp da distribuição, a chave geral e as empresas com o módulo.
  misterPainel: () => distReq('/distribuicao/mister'),
  misterEmpresas: (busca = '') => distReq(`/distribuicao/mister/empresas${busca ? `?busca=${encodeURIComponent(busca)}` : ''}`),
  // Versão 6, M6a (mig 468): quem fala com o Mister numa empresa (só o final do número) e o desligamento pela Diretoria.
  misterPessoas: (empresa: string) => distReq(`/distribuicao/mister/pessoas?empresa=${encodeURIComponent(empresa)}`),
  misterDesligarPessoa: (empresa: string, colaborador: string, motivo: string, encerrarSessoes = false) =>
    distReq('/distribuicao/mister/pessoas/desligar', { method: 'POST', body: JSON.stringify({ empresa, colaborador, motivo, encerrarSessoes }) }),
  // Versão 6, M6b (A1.0, mig 484): a conferência do aparelho, que só observa.
  misterAparelho: () => distReq('/distribuicao/mister/aparelho'),
  misterMudarAparelho: (ligado: boolean) => distReq('/distribuicao/mister/aparelho', { method: 'POST', body: JSON.stringify({ ligado }) }),
  misterConectar: (dto: { code: string; phoneNumberId: string; wabaId: string; forma: 'coexistencia' | 'api'; pin?: string }) =>
    distReq('/distribuicao/mister/numero/conectar', { method: 'POST', body: JSON.stringify(dto) }),
  misterDesconectar: () => distReq('/distribuicao/mister/numero/desconectar', { method: 'POST', body: '{}' }),
  misterLiberacao: (ligado: boolean) => distReq('/distribuicao/mister/liberacao', { method: 'POST', body: JSON.stringify({ ligado }) }),
  // A conexão do número do Mister por QR Code (Q2, mig 437): o aceite do risco, o QR, a conferência, a troca de forma.
  misterQrAceite: (versao: string) => distReq('/distribuicao/mister/qr/aceite', { method: 'POST', body: JSON.stringify({ aceito: true, versao }) }),
  misterQrGerar: (outroNumero = false, renovar = false) => distReq('/distribuicao/mister/qr/gerar', { method: 'POST', body: JSON.stringify({ outroNumero, renovar }) }),
  misterQrConferir: () => distReq('/distribuicao/mister/qr/conferir', { method: 'POST', body: '{}' }),
  misterQrTrocar: (para: 'oficial' | 'qr') => distReq('/distribuicao/mister/qr/trocar', { method: 'POST', body: JSON.stringify({ para }) }),
  misterQrDesconectar: () => distReq('/distribuicao/mister/qr/desconectar', { method: 'POST', body: '{}' }),
  // Os modelos de mensagem do Mister na Meta (avisos e resumos fora das 24 horas): a situação e o pedido de aprovação.
  misterModelos: () => distReq('/distribuicao/mister/modelos'),
  misterPedirModelos: () => distReq('/distribuicao/mister/modelos/pedir', { method: 'POST', body: '{}' }),
  // Os avisos para o suporte da DMS (F1.4 parte B): abertos ou resolvidos nas últimas 24 h, com a busca pela empresa.
  // A qualidade do Mister (F5, parte 1): só números das perguntas de todas as empresas, nos últimos 7 ou 30 dias.
  misterQualidade: (dias: 7 | 30) => distReq(`/distribuicao/mister/qualidade?dias=${dias}`),
  // O uso da IA por empresa e período, com o modelo e os tokens (D-AG-79): Diretoria e Técnico.
  misterUsoDaIa: (de: string, ate: string, empresa?: string) =>
    distReq(`/distribuicao/mister/uso-da-ia?de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}${empresa ? `&empresa=${encodeURIComponent(empresa)}` : ''}`),
  // A segurança do Mister (o Sentinela, parte 1): o que as proteções barraram, só contagens.
  misterSeguranca: (dias: 7 | 30) => distReq(`/distribuicao/mister/seguranca?dias=${dias}`),
  // S2 (mig 434): a análise com IA da Segurança — a última rodada com as propostas, rodar (gasta a chave da DMS) e decidir.
  misterAnalise: () => distReq('/distribuicao/mister/seguranca/analise'),
  rodarAnaliseDoMister: () => distReq('/distribuicao/mister/seguranca/analise', { method: 'POST', body: '{}' }),
  decidirPropostaDoSentinela: (id: string, decisao: 'tarefa' | 'descartada', tarefa: string) =>
    distReq('/distribuicao/mister/seguranca/analise/decisao', { method: 'POST', body: JSON.stringify({ id, decisao, tarefa }) }),
  // A avaliação de regressão do Mister (F5.3; mig 424): as rodadas, uma com as perguntas e rodar (gasta a chave da DMS).
  // `conjunto`: as perguntas (de sempre) ou a escolha do que vira mensagem (AG2, mig 595).
  misterAvaliacoes: (conjunto: 'perguntas' | 'decisao' = 'perguntas') => distReq(`/distribuicao/mister/avaliacoes?conjunto=${conjunto}`),
  misterAvaliacao: (id: string) => distReq(`/distribuicao/mister/avaliacoes/${encodeURIComponent(id)}`),
  rodarAvaliacaoDoMister: (conjunto: 'perguntas' | 'decisao' = 'perguntas') => distReq('/distribuicao/mister/avaliacoes', { method: 'POST', body: JSON.stringify({ conjunto }) }),
  // A avaliação automática do atendente virtual (Q1; mig 543): as rodadas com o portão, uma com os casos e rodar (gasta a chave da DMS).
  atendenteAvaliacoes: () => distReq('/distribuicao/atendente/avaliacoes'),
  atendenteAvaliacao: (id: string) => distReq(`/distribuicao/atendente/avaliacoes/${encodeURIComponent(id)}`),
  rodarAvaliacaoDoAtendente: () => distReq('/distribuicao/atendente/avaliacoes', { method: 'POST', body: '{}' }),
  // O uso do atendente por empresa (D3 do desempenho): os últimos 7 ou 30 dias, só números.
  usoDoAtendente: (dias: 7 | 30) => distReq(`/distribuicao/atendente/uso?dias=${dias}`),
  // M2b (mig 435): as instruções candidatas — o estado, pedir ao Mentor, a volta, avaliar, publicar e descartar.
  misterInstrucoes: () => distReq('/distribuicao/mister/instrucoes'),
  pedirCandidataAoMentor: () => distReq('/distribuicao/mister/instrucoes/candidata', { method: 'POST', body: '{}' }),
  pedirVoltaDasInstrucoes: () => distReq('/distribuicao/mister/instrucoes/volta', { method: 'POST', body: '{}' }),
  avaliarCandidataDoMister: () => distReq('/distribuicao/mister/instrucoes/avaliar', { method: 'POST', body: '{}' }),
  // Rodada 7, MIS-G-02: a candidata que a tela mostrou (outra no lugar dela é recusada com 409).
  publicarCandidataDoMister: (candidataId: string) =>
    distReq('/distribuicao/mister/instrucoes/publicar', { method: 'POST', body: JSON.stringify({ candidataId }) }),
  descartarCandidataDoMister: (candidataId: string) =>
    distReq('/distribuicao/mister/instrucoes/descartar', { method: 'POST', body: JSON.stringify({ candidataId }) }),
  // As dependências (F3, parte 2; mig 423): o inventário com a situação lida nas fontes oficiais, ler agora e decidir.
  dependencias: () => distReq('/distribuicao/dependencias'),
  lerDependencias: () => distReq('/distribuicao/dependencias/ler-agora', { method: 'POST', body: '{}' }),
  decidirDependencia: (fonte: string, decisao: 'conferida' | 'nao_se_aplica', nota: string) =>
    distReq(`/distribuicao/dependencias/${encodeURIComponent(fonte)}/decisao`, { method: 'POST', body: JSON.stringify({ decisao, nota }) }),
  // M2a (mig 432): "Virou tarefa" / "Não se aplica" num padrão do "O que melhorar", e desfazer.
  decidirPadraoDoMister: (chave: string, decisao: 'tarefa' | 'nao_se_aplica', motivo: string, tarefa: string) =>
    distReq('/distribuicao/mister/qualidade/decisao', { method: 'POST', body: JSON.stringify({ chave, decisao, motivo, tarefa }) }),
  desfazerDecisaoDoMister: (chave: string) => distReq('/distribuicao/mister/qualidade/desfazer', { method: 'POST', body: JSON.stringify({ chave }) }),
  misterAvisos: (situacao: 'abertos' | 'resolvidos', busca = '') =>
    distReq(`/distribuicao/mister/avisos?situacao=${situacao}${busca ? `&busca=${encodeURIComponent(busca)}` : ''}`),
  // Vigia de código (mig 572; protótipo `mockups/regem-vigia-de-codigo.html`): a situação, os achados, as voltas e a chave.
  vigiaCodigo: () => distReq('/distribuicao/vigia-codigo'),
  vigiaCodigoAchados: (f: { situacao: string; tipo: string; gravidade: string; busca: string }) => {
    const q = new URLSearchParams({ situacao: f.situacao });
    if (f.tipo) q.set('tipo', f.tipo);
    if (f.gravidade) q.set('gravidade', f.gravidade);
    if (f.busca.trim()) q.set('busca', f.busca.trim());
    return distReq(`/distribuicao/vigia-codigo/achados?${q.toString()}`);
  },
  vigiaCodigoAchado: (id: string) => distReq(`/distribuicao/vigia-codigo/achados/${encodeURIComponent(id)}`),
  // A decisão leva a situação que a tela mostrou (`de`): mudou no meio = 409.
  decidirAchadoDoVigia: (id: string, corpo: { decisao: string; de: string; link?: string; motivo?: string }) =>
    distReq(`/distribuicao/vigia-codigo/achados/${encodeURIComponent(id)}/decisao`, { method: 'POST', body: JSON.stringify(corpo) }),
  vigiaCodigoVoltas: (antes?: string | null) =>
    distReq(`/distribuicao/vigia-codigo/voltas${antes ? `?antes=${encodeURIComponent(antes)}` : ''}`),
  vigiaCodigoVolta: (id: string) => distReq(`/distribuicao/vigia-codigo/voltas/${encodeURIComponent(id)}`),
  chaveDoVigia: () => distReq('/distribuicao/vigia-codigo/chave'),
  // `atual` = o id da chave que a tela mostrou (null = "sem chave"); outra no lugar dela = 409.
  gerarChaveDoVigia: (atual: string | null) =>
    distReq('/distribuicao/vigia-codigo/chave', { method: 'POST', body: JSON.stringify({ atual }) }),
  // Regras por cidade dos Vencimentos (mig 605; protótipo `mockups/regem-vencimentos.html`): o prazo, a folga sugerida e a
  // norma de cada papel, por lugar. Mudar e conferir levam a `versao` que a tela leu: outra pessoa mudou no meio = 409.
  regrasPorCidade: (f: { situacao: string; busca: string }) => {
    const q = new URLSearchParams({ situacao: f.situacao });
    if (f.busca.trim()) q.set('busca', f.busca.trim());
    return distReq(`/distribuicao/regras-por-cidade?${q.toString()}`);
  },
  regraPorCidade: (id: string) => distReq(`/distribuicao/regras-por-cidade/${encodeURIComponent(id)}`),
  criarRegra: (corpo: Record<string, unknown>) => distReq('/distribuicao/regras-por-cidade', { method: 'POST', body: JSON.stringify(corpo) }),
  mudarRegra: (id: string, corpo: Record<string, unknown> & { versao: number }) =>
    distReq(`/distribuicao/regras-por-cidade/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify(corpo) }),
  conferirRegra: (id: string, versao: number) =>
    distReq(`/distribuicao/regras-por-cidade/${encodeURIComponent(id)}/conferir`, { method: 'POST', body: JSON.stringify({ versao }) }),
};

// Upload multipart: NÃO define Content-Type (o browser injeta o boundary).
async function uploadFile(path: string, file: File | null, campos?: Record<string, string>) {
  const token = getJwt();
  const form = new FormData();
  if (file) form.append('file', file);
  for (const [k, v] of Object.entries(campos ?? {})) form.append(k, v);
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method: 'POST',
      credentials: ehEdge() ? 'same-origin' : 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        // A loja em uso vai junto, como no `req`: a prévia de importação de produtos compara o
        // arquivo com o cadastro que a pessoa enxerga (o da loja + o compartilhado).
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
      },
      body: form,
    });
  } catch {
    throw new Error('Sem conexão com o servidor. Verifique a internet.');
  }
  if (res.status === 401) {
    sessaoExpirou();
    throw new Error('Sessão expirada. Entre novamente.');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as any);
    // O `code` do servidor vai junto (FIN-R9-01, rodada 10: o extrato reage ao EXTRATO_TELA_ANTIGA). `ApiError` estende `Error`:
    // quem lê `.message` segue igual.
    throw new ApiError({ status: res.status, code: body.code, message: body.message || `Erro ${res.status}` });
  }
  // `arquivo`: a impressão do arquivo, só na empresa que confere a foto repetida (mig 654).
  return res.json() as Promise<{ url: string; path: string; arquivo?: string }>;
}

export const api = {
  get: (path: string) => req(path),
  upload: (file: File) => uploadFile('/midia/upload', file),
  // A foto do rótulo de um insumo (Avisos ao cliente): só é lida, e não fica guardada.
  fotoDoRotulo: (file: File) => uploadFile('/rotulos/foto', file) as unknown as Promise<unknown>,
  /** Uma foto para uma porta que responde o que leu dela. */
  mandarFoto: (path: string, file: File) => uploadFile(path, file) as unknown as Promise<unknown>,
  post: (path: string, body: Record<string, unknown>) =>
    req(path, { method: 'POST', body: JSON.stringify(body) }),
  patch: (path: string, body: Record<string, unknown>) =>
    req(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: (path: string, body: Record<string, unknown>) =>
    req(path, { method: 'PUT', body: JSON.stringify(body) }),
  del: (path: string) => req(path, { method: 'DELETE' }),
  // Workspace da empresa: pelo e-mail da loja, devolve nome, unidades e os
  // módulos do plano. É o passo anterior ao login (não exige sessão).
  workspace: (email: string) =>
    req(`/publico/workspace?email=${encodeURIComponent(email)}`),
  // Edge: a empresa/unidade já são fixas na instalação — abre direto no login.
  workspaceLocal: () => req('/publico/workspace/local'),
  // Aceita e-mail (gestão) ou usuário/apelido (quem não tem e-mail). O backend
  // decide pelo formato; `tenantId` escopa o apelido no workspace da empresa.
  // `novaSenha` só no primeiro acesso com a senha provisória (403 `SENHA_PROVISORIA`): cria a senha e entra na mesma chamada.
  login: (identificador: string, senha: string, tenantId?: string, novaSenha?: string) =>
    req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identificador, senha, ...(tenantId ? { tenantId } : {}), ...(novaSenha ? { novaSenha } : {}) }),
    }),
  pinLogin: (unidadeId: string, pin: string) =>
    req('/auth/pin', {
      method: 'POST',
      body: JSON.stringify({ unidadeId, pin }),
    }),
  // Passo 1: valida e dispara o código por e-mail (não cria conta ainda).
  register: (body: {
    empresaNome: string;
    nome: string;
    email: string;
    usuario: string;
    senha: string;
    cnpj?: string;
    endereco?: string;
  }) => req('/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  // Passo 2: confirma o código de 6 dígitos → cria a conta e retorna a sessão.
  verificarCadastro: (email: string, codigo: string) =>
    req('/auth/verificar-cadastro', { method: 'POST', body: JSON.stringify({ email, codigo }) }),
  reenviarCodigoCadastro: (email: string) =>
    req('/auth/reenviar-codigo', { method: 'POST', body: JSON.stringify({ email }) }),
  tarefasDoDia: (data: string) => req(`/tarefas-instancias?data=${data}`),
  escalaDoDia: (data: string) => req(`/escala?data=${data}`),
  escalaSemana: (inicio: string) => req(`/escala/semana?inicio=${inicio}`),
  escalaPeriodo: (de: string, ate: string) =>
    req(`/escala/periodo?de=${de}&ate=${ate}`),
  contagemListas: () => req('/contagem/listas'),
  atualizarContagemLista: (id: string, body: Record<string, unknown>) =>
    req(`/contagem/listas/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  contagemHistorico: (id: string) => req(`/contagem/listas/${id}/execucoes`),
  criarContagemLista: (body: Record<string, unknown>) =>
    req('/contagem/listas', { method: 'POST', body: JSON.stringify(body) }),
  removerContagemLista: (id: string) =>
    req(`/contagem/listas/${id}`, { method: 'DELETE' }),
  iniciarContagem: (listaId: string) =>
    req(`/contagem/listas/${listaId}/iniciar`, { method: 'POST', body: '{}' }),
  salvarContagem: (execId: string, body: Record<string, unknown>) =>
    req(`/contagem/execucoes/${execId}/salvar`, { method: 'POST', body: JSON.stringify(body) }),
  comprasListas: () => req('/compras/listas'),
  comprasSugestao: () => req('/compras/sugestao'),
  criarCompraLista: (body: Record<string, unknown>) =>
    req('/compras/listas', { method: 'POST', body: JSON.stringify(body) }),
  removerCompraLista: (id: string) =>
    req(`/compras/listas/${id}`, { method: 'DELETE' }),
  receberCompra: (id: string, body: unknown) =>
    req(`/compras/listas/${id}/receber`, { method: 'POST', body: JSON.stringify(body) }),
  // A bebida destilada (mig 635), na nuvem e no servidor da loja: o que a entrada precisa mostrar, e o que juntar da que ficou separada.
  destiladosDaEntrada: (tipo: 'compra' | 'recebimento', id: string) =>
    req(`/estoque/destilados/entrada?tipo=${tipo}&id=${encodeURIComponent(id)}`) as Promise<EntradaDoDestilado>,
  suspeitaDoDestilado: (itemId: string, entrada?: string) =>
    req(`/estoque/destilados/${encodeURIComponent(itemId)}${entrada ? `?entrada=${encodeURIComponent(entrada)}` : ''}`) as Promise<SuspeitaDoDestilado>,
  /** A pasta em PDF desce com a sessão: um link sozinho não a leva. */
  pastaDaSuspeita: async (itemId: string, entrada?: string): Promise<{ blob: Blob; nome: string }> => {
    const token = getJwt();
    const semRede = (): never => {
      throw new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' });
    };
    const res = await fetch(`${apiBase()}/estoque/destilados/${encodeURIComponent(itemId)}/pasta${entrada ? `?entrada=${encodeURIComponent(entrada)}` : ''}`, {
      credentials: ehEdge() ? 'same-origin' : 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
      },
    }).catch(semRede);
    if (res.status === 401) {
      sessaoExpirou();
      throw new Error('Sessão expirada. Entre novamente.');
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { message?: unknown };
      throw new Error(res.status < 500 && typeof j?.message === 'string' ? j.message : 'Não consegui montar a pasta agora.');
    }
    return { blob: await res.blob().catch(semRede), nome: nomeDoAnexo(res.headers.get('Content-Disposition')) ?? 'bebida-separada.pdf' };
  },
  compraLista: (id: string) => req(`/compras/listas/${id}`),
  // "Informar a validade" da linha recebida com "não sei" (P1 de "Pedidos e recebimento", mig 504).
  informarValidadeCompra: (listaId: string, itemId: string, body: { validade?: string; validadeIndefinida?: boolean }) =>
    req(`/compras/listas/${listaId}/itens/${itemId}/validade`, { method: 'POST', body: JSON.stringify(body) }),
  // O pedido em texto e os links que abrem o WhatsApp e o e-mail de quem está usando; e o registro
  // de que a pessoa enviou (é ela quem diz — o sistema só abre o aplicativo).
  pedidoParaEnviar: (id: string) => req(`/compras/listas/${id}/envio`),
  marcarPedidoEnviado: (id: string, canal: 'whatsapp' | 'email') =>
    req(`/compras/listas/${id}/enviado`, { method: 'POST', body: JSON.stringify({ canal }) }),
  // Lista nova só com o que faltou de uma compra já recebida (uma por lista de origem).
  gerarListaDoQueFaltou: (id: string, body?: { dataRecebimento?: string }) =>
    req(`/compras/listas/${id}/faltante`, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  diasEspeciais: (de?: string, ate?: string) => {
    const p = new URLSearchParams();
    if (de) p.set('de', de);
    if (ate) p.set('ate', ate);
    const q = p.toString();
    return req(`/dias-especiais${q ? `?${q}` : ''}`);
  },
  criarDiaEspecial: (body: Record<string, unknown>) =>
    req('/dias-especiais', { method: 'POST', body: JSON.stringify(body) }),
  removerDiaEspecial: (id: string) =>
    req(`/dias-especiais/${id}`, { method: 'DELETE' }),
  dashboard: (data: string) => req(`/dashboard?data=${data}`),
  dashboardTimeline: (data: string) => req(`/dashboard/timeline?data=${data}`),
  setores: () => req('/setores'),
  produtos: () => req('/produtos'),
  produto: (id: string) => req(`/produtos/${id}`),
  criarProduto: (body: Record<string, unknown>) =>
    req('/produtos', { method: 'POST', body: JSON.stringify(body) }),
  atualizarProduto: (id: string, body: Record<string, unknown>) =>
    req(`/produtos/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removerProduto: (id: string) =>
    req(`/produtos/${id}`, { method: 'DELETE' }),
  duplicarProduto: (id: string) =>
    req(`/produtos/${id}/duplicar`, { method: 'POST' }),
  // "Juntar cópias" (mig 610): as cópias sem código de um produto com código, em outra categoria, e juntar uma ao original
  // (a categoria dela vira "Também aparece em" do original; ela fica INATIVA, nunca apagada). `juntarBloqueado` = a frase
  // do servidor da loja atrasado (o "Juntar" espera a atualização). O juntar leva o que o diálogo mostrou (`esperado`):
  // mudou no meio → 409 JUNTAR_MUDOU com o efeito de agora.
  copiasParaJuntar: () =>
    req('/produtos/copias-para-juntar') as Promise<{ pares: unknown[]; juntarBloqueado: string | null }>,
  juntarAoOriginal: (
    copiaId: string,
    originalId: string,
    esperado: { categoriasAcrescentadas: string[]; canaisLigadosNoOriginal: string[]; recorrenciasTrocadas: string[] },
  ) =>
    req(`/produtos/${copiaId}/juntar-ao-original`, {
      method: 'POST',
      body: JSON.stringify({ originalId, esperado }),
    }) as Promise<{ repetido?: boolean; recorrenciasTrocadas?: string[] }>,
  // "Reativar" o produto inativo (a cópia que o "Juntar" inativou): ação própria e auditada — o PATCH não aceita `ativo`.
  reativarProduto: (id: string) =>
    req(`/produtos/${id}/reativar`, { method: 'POST' }) as Promise<{ id: string; ativo: true; repetido: boolean }>,
  // iFood pelo Orzuni (mig 369): o preço no iFood e o "está no iFood" só aparecem com o direito ligado.
  ifoodPeloOrzuni: () => req('/produtos/ifood-pelo-orzuni') as Promise<{ ligado: boolean }>,
  // O "último envio ao iFood" do produto / da opção, por loja (mig 370). No servidor da loja vem da nuvem;
  // `semConexao` = não deu para ler (não é "nenhum envio").
  produtoIfoodEnvios: (id: string) => req(`/produtos/${id}/ifood-envios`) as Promise<{ envios: any[]; semConexao: boolean }>,
  opcaoIfoodEnvios: (id: string) => req(`/produtos/opcoes/${id}/ifood-envios`) as Promise<{ envios: any[]; semConexao: boolean }>,
  // A 99 (mig 401; R3 F2): o preço na 99 e o "está na 99" só aparecem com o direito `precos_na_99` ligado.
  precosNa99: () => req('/produtos/precos-na-99') as Promise<{ ligado: boolean }>,
  // O "último envio à 99" do produto, por loja (mig 402) — o mesmo formato do iFood.
  produto99Envios: (id: string) => req(`/produtos/${id}/99-envios`) as Promise<{ envios: any[]; semConexao: boolean }>,
  // O "último envio à 99" de um complemento (mig 404 — a mesma fila, pelo id da opção).
  opcao99Envios: (id: string) => req(`/produtos/opcoes/${id}/99-envios`) as Promise<{ envios: any[]; semConexao: boolean }>,
  // Gestão do catálogo (R3 F1/F2): o preço e a pausa de UM canal, com auditoria. Preço: 'regem' (venda), 'ifood' ou
  // '99food' (vazio = "o Regem não mexe"; pede "Ver valores em R$"). Pausa: 'regem' desliga balcão e cardápio digital
  // juntos; 'ifood' e '99food' pausam só o seu canal. `mudou: false` = já estava assim. R3 F7: a pausa aceita também o
  // canal das outras integrações do Cadastros (anotaai, keeta…), um por vez — o formulário de editar não regrava a lista.
  // Mig 609: 'regem' = o preço no BALCÃO; 'cardapio' = o preço no cardápio digital (vazio = o mesmo do balcão).
  precoDoCanal: (id: string, canal: 'regem' | 'cardapio' | 'ifood' | '99food', valor: string | null) =>
    req(`/produtos/${id}/preco-canal`, { method: 'PUT', body: JSON.stringify({ canal, valor }) }) as Promise<{
      canal: string;
      valor: string | null;
      mudou: boolean;
    }>,
  // "Pausar os N produtos" da bebida separada para conferência (mig 635): cada um nos canais que a prévia mostrou, numa gravação só.
  pausarVarios: (produtos: { id: string; canais: string[] }[]) =>
    req('/produtos/pausar-varios', { method: 'POST', body: JSON.stringify({ produtos }) }) as Promise<{ mudaram: { id: string; canais: string[] }[]; jaPausados: number }>,
  pausaDoCanal: (id: string, canal: string, pausado: boolean) =>
    req(`/produtos/${id}/pausa-canal`, { method: 'PUT', body: JSON.stringify({ canal, pausado }) }) as Promise<{
      canal: string;
      pausado: boolean;
      mudou: boolean;
      disponivelBalcao: boolean;
      disponivelCardapio: boolean;
      canaisPausados: string[];
    }>,
  // Gestão do catálogo › Complementos (R3 F3a): os grupos com as opções (preço no grupo, código, "Em falta", pausas,
  // preço de cada app) e os produtos que os usam; `pausaBloqueada` = por que a pausa por canal ainda não vale.
  complementosGestao: () =>
    req('/produtos/complementos-gestao') as Promise<{ grupos: any[]; pausaBloqueada: string | null }>,
  // O preço do complemento num grupo do Regem (pede "Ver valores em R$"; refaz o preço nos produtos do grupo).
  precoDaOpcaoNoGrupo: (grupoId: string, opcaoId: string, valor: string) =>
    req(`/produtos/complementos-catalogo/${grupoId}/opcoes/${opcaoId}/preco`, { method: 'PUT', body: JSON.stringify({ valor }) }) as Promise<{
      valor: string;
      mudou: boolean;
    }>,
  // O preço do complemento num app (um por código, em todos os grupos): 'ifood' ou '99food'; vazio = o Regem não mexe.
  precoDaOpcaoNoCanal: (id: string, canal: 'ifood' | '99food', valor: string | null) =>
    req(`/produtos/opcoes/${id}/preco-canal`, { method: 'PUT', body: JSON.stringify({ canal, valor }) }) as Promise<{
      canal: string;
      valor: string | null;
      mudou: boolean;
    }>,
  // R3 G3: a FOTO do complemento (só `imagem_ref`, com auditoria); vazio tira a foto.
  fotoDaOpcao: (id: string, imagemRef: string) =>
    req(`/produtos/opcoes/${id}/foto`, { method: 'PUT', body: JSON.stringify({ imagemRef }) }) as Promise<{ imagemRef: string | null; mudou: boolean }>,
  // A pausa do complemento num canal (em todos os grupos): 'regem' (balcão e cardápio digital), 'ifood', '99food'.
  pausaDaOpcaoNoCanal: (id: string, canal: 'regem' | 'ifood' | '99food', pausado: boolean) =>
    req(`/produtos/opcoes/${id}/pausa-canal`, { method: 'PUT', body: JSON.stringify({ canal, pausado }) }) as Promise<{
      canal: string;
      pausado: boolean;
      mudou: boolean;
      canaisPausados: string[];
      esgotado: boolean;
    }>,
  // "Conferir com os apps" (R3 F4a; mig 405): a última leitura do iFood (pelo Orzuni) ou da 99 da loja do topo, comparada
  // com o Regem pelo código PDV. Lê ao abrir (no máximo uma vez por dia) e com `ler` ("Ler agora"). Nasce desligada (a
  // distribuição liga); no servidor da loja, vem da nuvem.
  conferenciaLigada: () => req('/catalogo/conferencia/ligada') as Promise<{ ligada: boolean }>,
  conferencia: (canal: CanalConferido, ler = false) =>
    req(`/catalogo/conferencia?canal=${canal}${ler ? '&ler=1' : ''}`) as Promise<RespostaDaConferencia>,
  conferenciaIgnorar: (dto: { canal: CanalConferido; tipo: TipoConferido; chave: string; nome: string }) =>
    req('/catalogo/conferencia/ignorar', { method: 'POST', body: JSON.stringify(dto) }) as Promise<{ ok: boolean }>,
  conferenciaDesfazer: (dto: { canal: CanalConferido; tipo: TipoConferido; chave: string }) =>
    req('/catalogo/conferencia/desfazer', { method: 'POST', body: JSON.stringify(dto) }) as Promise<{ ok: boolean; ignorada?: boolean }>,
  // Usar o preço do app no Regem (uma linha ou várias; pede "Ver valores em R$"): o que não deu volta em `recusas`.
  // INT-R1-59: cada linha leva o preço do app que a tela MOSTROU, e `lidoEm` a leitura dela; o servidor só grava o que a pessoa
  // aprovou (o valor que mudou volta em `recusas` com `precoAgora`) e diz em `gravados` o que FOI gravado.
  // INT-R1-77: e o produto que a linha mostrava (`regemId`) — o código que mudou de produto volta em `recusas` (`PRODUTO_MUDOU`).
  conferenciaUsarPreco: (dto: { canal: CanalConferido; tipo: TipoConferido; lidoEm: string | null; linhas: { chave: string; preco: number; regemId: string }[] }) =>
    req('/catalogo/conferencia/usar-preco-do-app', { method: 'POST', body: JSON.stringify(dto) }) as Promise<{
      feitos: number;
      recusas: { chave: string; motivo: string; codigo?: 'PRECO_MUDOU' | 'PRODUTO_MUDOU'; precoAgora?: number | null; regemAgora?: number | null }[];
      gravados: { chave: string; regemId: string; nome: string; de: number | null; para: number }[];
      leituraMudou?: boolean;
    }>,
  // Mandar o preço do Regem ao app: a linha volta à fila do envio daquele app nesta loja.
  conferenciaMandarPreco: (dto: { canal: CanalConferido; tipo: TipoConferido; chave: string }) =>
    req('/catalogo/conferencia/mandar-preco-ao-app', { method: 'POST', body: JSON.stringify(dto) }) as Promise<{ ok: boolean; frase: string }>,
  // Tirar o "Está no <app>" do produto que o app não tem.
  conferenciaTirarDoApp: (dto: { canal: CanalConferido; chave: string }) =>
    req('/catalogo/conferencia/tirar-do-app', { method: 'POST', body: JSON.stringify(dto) }) as Promise<{ ok: boolean; mudou: boolean }>,
  // "Marcar os que batem pelo código" (protótipo `regem-conferir-marcar-pelo-codigo.html`): o produto ganha o "Está no
  // <app>", o preço do app só no campo do app que estava vazio e a pausa como o app está. Pede "Ver valores em R$"; o que
  // não deu volta em `recusas` com o motivo.
  conferenciaMarcarPeloCodigo: (dto: { canal: CanalConferido; chaves: string[] }) =>
    req('/catalogo/conferencia/marcar-pelo-codigo', { method: 'POST', body: JSON.stringify(dto) }) as Promise<{
      feitos: number;
      recusas: { chave: string; motivo: string }[];
      marcados: { chave: string; regemId: string; nome: string; preco: { de: number | null; para: number | null }; pausado: { de: boolean; para: boolean } }[];
    }>,
  // O aviso de Produtos e preços: quantos produtos ativos batem pelo código e estão sem a marca, pela ÚLTIMA leitura (não
  // lê o app). `null` = sem leitura, app desligado ou conferência desligada (o aviso não aparece).
  conferenciaSemMarca: () =>
    req('/catalogo/conferencia/sem-marca') as Promise<{ canais: Record<CanalConferido, { semMarca: number; lidoEm: string } | null> }>,
  // "Ligar a um produto" e "Corrigir o código" (R3 F4b): o produto ganha o código do item "só no app" e copia o preço e a
  // pausa de lá (nada muda no app; pede "Ver valores em R$").
  // "％ Taxas e margem" da loja do topo (R3 F5; mig 407): o que a calculadora de preço usa e os números das vendas (o
  // faturamento da empresa só ao presidente). Pede "Ver valores em R$"; no servidor da loja, vem da nuvem.
  taxas: () => req('/catalogo/taxas') as Promise<RespostaDasTaxas>,
  salvarTaxas: (taxas: unknown) => req('/catalogo/taxas', { method: 'PUT', body: JSON.stringify({ taxas }) }) as Promise<RespostaDasTaxas>,
  // As fotos dos apps pela última leitura da conferência (R3 F6): `produtoId → endereço` por app (vazio sem a conferência).
  conferenciaFotos: () => req('/catalogo/conferencia/fotos') as Promise<FotosDaLoja>,
  // "Mandar esta foto à 99" (R3 F6): a foto do Regem vai à 99 pelo endereço público dela.
  // R3 G3: `{ opcaoId }` manda a foto do complemento.
  conferenciaFoto99: (alvo: string | { opcaoId: string }) =>
    req('/catalogo/conferencia/foto-99', { method: 'POST', body: JSON.stringify(typeof alvo === 'string' ? { produtoId: alvo } : alvo) }) as Promise<{
      ok: boolean;
      frase: string;
    }>,
  // R3 F6b: a foto do Regem ao item do iFood pela porta do Orzuni, NA HORA (a frase diz o que o iFood respondeu). F6c:
  // `imagem` = a cópia enquadrada (data-URI) quando a foto do Regem não serve como está; sem ela, vai a original.
  conferenciaFotoIfood: (produtoId: string, imagem?: string) =>
    req('/catalogo/conferencia/foto-ifood', { method: 'POST', body: JSON.stringify(imagem ? { produtoId, imagem } : { produtoId }) }) as Promise<{
      ok: boolean;
      frase: string;
    }>,
  // R3 G1: "Usar esta foto no Regem" — a foto do app (da última leitura) vem para o armazenamento do Regem; volta o
  // endereço novo, que a gaveta põe no campo da foto (a pessoa salva).
  // R3 G3: `{ opcaoId }` traz a foto do complemento.
  conferenciaUsarFoto: (alvo: string | { opcaoId: string }, canal: CanalConferido) =>
    req('/catalogo/conferencia/usar-foto', {
      method: 'POST',
      body: JSON.stringify({ ...(typeof alvo === 'string' ? { produtoId: alvo } : alvo), canal }),
    }) as Promise<{ ok: boolean; url: string; frase: string }>,
  // INT-R1-86: com a prévia que a gaveta mostrou (`previaDoLigar`) e a leitura dela; o que mudou volta 409 `PREVIA_MUDOU`.
  conferenciaLigar: (dto: {
    canal: CanalConferido;
    chave: string;
    produtoId: string;
    lidoEm: string | null;
    previa: { pdv: string; preco: number | null; pausado: boolean };
  }) =>
    req('/catalogo/conferencia/ligar', { method: 'POST', body: JSON.stringify(dto) }) as Promise<{ ok: boolean; frase: string; leituraMudou?: boolean }>,
  // "Publicar nas integrações" (Cadastros › Cardápio): a situação de cada integração que usa o cardápio e o publicar
  // (GoGeM na hora; quem lê pela porta lê de novo; o iFood já vai sozinho). Só gestão; no servidor da loja vem da nuvem.
  integracoesDoCardapio: () => req('/integracoes/publicar') as Promise<SituacaoIntegracoes>,
  publicarNasIntegracoes: () =>
    req('/integracoes/publicar', { method: 'POST', body: '{}' }) as Promise<SituacaoIntegracoes & { resumo: string }>,
  // Gestão do catálogo › o totem (GoGeM) e a TV (RegeMBoard) — protótipo `regem-catalogo-totem-tv.html`. TT-1: a ligação
  // viva NESTA loja (`null` = não deu para ler agora; no servidor da loja vem da nuvem). Só gestão.
  canaisDoCatalogo: () =>
    req('/integracoes/publicar/canais') as Promise<{
      totem: boolean | null;
      tv: boolean | null;
      semConexao: boolean;
      /** Só com o totem ligado: a etapa que ninguém completa, pelo id do produto (TT-11). */
      naoFecham?: Record<string, { etapa: string; pede: number; tem: number }>;
    }>,
  // TT-3/TT-10: depois de pausar, reativar ou editar, publica no totem na hora (no servidor da loja, os produtos sobem antes
  // para a nuvem). `publicado: false` = ficou guardado no Regem; a frase diz por quê.
  publicarNoTotem: (produtoIds: string[]) =>
    req('/integracoes/publicar/totem', { method: 'POST', body: JSON.stringify({ produtoIds }) }) as Promise<{
      publicado: boolean;
      frase: string;
      semConexao: boolean;
    }>,
  produtoCategorias: () => req('/produtos/categorias'),
  criarCategoriaProduto: (body: Record<string, unknown>) =>
    req('/produtos/categorias', { method: 'POST', body: JSON.stringify(body) }),
  atualizarCategoriaProduto: (id: string, body: Record<string, unknown>) =>
    req(`/produtos/categorias/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  excluirCategoriaProduto: (id: string) =>
    req(`/produtos/categorias/${id}`, { method: 'DELETE' }),
  reordenarCategoriasProduto: (ids: string[]) =>
    req('/produtos/categorias/reordenar', { method: 'POST', body: JSON.stringify({ ids }) }),
  // Opções reutilizáveis do catálogo (Fase 2)
  opcoesCatalogo: () => req('/produtos/opcoes'),
  criarOpcaoCatalogo: (body: Record<string, unknown>) =>
    req('/produtos/opcoes', { method: 'POST', body: JSON.stringify(body) }),
  atualizarOpcaoCatalogo: (id: string, body: Record<string, unknown>) =>
    req(`/produtos/opcoes/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  excluirOpcaoCatalogo: (id: string) =>
    req(`/produtos/opcoes/${id}`, { method: 'DELETE' }),
  excluirOpcoesMassa: (ids: string[]) =>
    req('/produtos/opcoes/massa/excluir', { method: 'POST', body: JSON.stringify({ ids }) }),
  precoCustoOpcoesMassa: (ids: string[], precoCusto: number) =>
    req('/produtos/opcoes/massa/preco', { method: 'PATCH', body: JSON.stringify({ ids, precoCusto }) }),
  // O código PDV de vários produtos e opções, direto da lista (um pedido, tudo ou nada; a recusa vem em `details.recusas`).
  trocarCodigosPdv: (trocas: { tipo: 'produto' | 'opcao'; id: string; de: string | null; para: string | null }[]) =>
    req('/produtos/codigos-pdv', { method: 'PATCH', body: JSON.stringify({ trocas }) }),
  // Complementos reutilizáveis do catálogo (Fase 3)
  complementosCatalogo: () => req('/produtos/complementos-catalogo'),
  // Sobe complementos importados (motor) para o catálogo reutilizável, dedup idêntico.
  sincronizarComplementosCatalogo: () =>
    req('/produtos/complementos-catalogo/sincronizar', { method: 'POST' }),
  criarComplementoCatalogo: (body: Record<string, unknown>) =>
    req('/produtos/complementos-catalogo', { method: 'POST', body: JSON.stringify(body) }),
  atualizarComplementoCatalogo: (id: string, body: Record<string, unknown>) =>
    req(`/produtos/complementos-catalogo/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  excluirComplementoCatalogo: (id: string) =>
    req(`/produtos/complementos-catalogo/${id}`, { method: 'DELETE' }),
  // Produto ↔ complementos reutilizáveis (Fase 4 — materializa no motor)
  // Ordem de produção (mig 130).
  ordensProducao: (q = '') => req('/ordens-producao' + (q ? `?${q}` : '')),
  criarOrdemProducao: (body: Record<string, unknown>) =>
    req('/ordens-producao', { method: 'POST', body: JSON.stringify(body) }),
  liberarOrdem: (id: string) => req(`/ordens-producao/${id}/liberar`, { method: 'POST', body: '{}' }),
  iniciarOrdem: (id: string) => req(`/ordens-producao/${id}/iniciar`, { method: 'POST', body: '{}' }),
  concluirOrdem: (id: string, body: Record<string, unknown>) =>
    req(`/ordens-producao/${id}/concluir`, { method: 'POST', body: JSON.stringify(body) }),
  cancelarOrdem: (id: string, motivo?: string) =>
    req(`/ordens-producao/${id}/cancelar`, { method: 'POST', body: JSON.stringify({ motivo }) }),
  ordemRecorrencia: (body: Record<string, unknown>) =>
    req('/ordens-producao/recorrencia', { method: 'POST', body: JSON.stringify(body) }),
  // `dias=N` (EST-R1-97 R2): os últimos N dias no dia da LOJA, resolvidos pelo servidor — a tela não sabe o fuso dela.
  ordensRelatorio: (consulta: string) =>
    req(`/ordens-producao/relatorio${consulta ? `?${consulta}` : ''}`),
  // Direcionamento do catálogo em massa (produto → KDS/impressora).
  direcionamento: () => req('/produtos/direcionamento'),
  setDirecionamento: (produtoIds: string[], equipamentoIds: string[], modo: 'substituir' | 'adicionar') =>
    req('/produtos/direcionamento', {
      method: 'PUT',
      body: JSON.stringify({ produtoIds, equipamentoIds, modo }),
    }),
  // KDS: impressão guiada por etapa (mig 129).
  setImpressaoEtapa: (id: string, body: { imprimeAoAvancar: boolean; imprimeNoStatus: string; impressoraDestinoId: string | null }) =>
    req(`/equipamento/${id}/impressao-etapa`, { method: 'PATCH', body: JSON.stringify(body) }),
  // Destinos próprios (KDS/impressora) de opção e etapa — mig 127. Vazio = herda do produto.
  opcaoDestinos: (id: string) => req(`/produtos/opcoes/${id}/destinos`),
  setOpcaoDestinos: (id: string, equipamentoIds: string[]) =>
    req(`/produtos/opcoes/${id}/destinos`, { method: 'PUT', body: JSON.stringify({ equipamentoIds }) }),
  complementoDestinos: (id: string) => req(`/produtos/complementos-catalogo/${id}/destinos`),
  setComplementoDestinos: (id: string, equipamentoIds: string[]) =>
    req(`/produtos/complementos-catalogo/${id}/destinos`, {
      method: 'PUT',
      body: JSON.stringify({ equipamentoIds }),
    }),
  produtoEtapas: (id: string) => req(`/produtos/${id}/complementos-catalogo`),
  setProdutoEtapas: (id: string, ids: string[]) =>
    req(`/produtos/${id}/complementos-catalogo`, { method: 'PUT', body: JSON.stringify({ ids }) }),
  fichasLista: () => req('/fichas'),
  ficha: (id: string) => req(`/fichas/${id}`),
  // Fiscal (Fase G)
  fiscalConfig: (unidadeId?: string) =>
    req(`/fiscal/config${unidadeId ? `?unidadeId=${unidadeId}` : ''}`),
  setFiscalConfig: (body: Record<string, unknown>) =>
    req('/fiscal/config', { method: 'PUT', body: JSON.stringify(body) }),
  // Quais terminais (PDV/totem) emitem NFC-e — só presidente e gerência (mig 288).
  terminaisFiscais: () => req('/fiscal/terminais'),
  definirTerminalFiscal: (id: string, emiteNfce: boolean) =>
    req(`/fiscal/terminais/${id}`, { method: 'PUT', body: JSON.stringify({ emiteNfce }) }),
  // Certificado A1 e CSC: a leitura traz só dados públicos; a escrita guarda cifrado (mig 279).
  fiscalCredencial: (unidadeId?: string) =>
    req(`/fiscal/credencial${unidadeId ? `?unidadeId=${unidadeId}` : ''}`),
  enviarCertificadoFiscal: (body: { pfxBase64: string; senha: string; unidadeId?: string }) =>
    req('/fiscal/credencial/certificado', { method: 'PUT', body: JSON.stringify(body) }),
  salvarCscFiscal: (body: { ambiente: '1' | '2'; cscId: string; csc: string; unidadeId?: string }) =>
    req('/fiscal/credencial/csc', { method: 'PUT', body: JSON.stringify(body) }),
  // Assina uma nota de EXEMPLO com o certificado guardado e confere. Sem SEFAZ, sem gravar.
  testarCertificadoFiscal: () =>
    req('/fiscal/credencial/testar', { method: 'POST', body: '{}' }),
  // Consulta de status da SEFAZ com o certificado guardado. Não emite nada.
  statusSefaz: () => req('/fiscal/sefaz/status', { method: 'POST', body: '{}' }),
  // NFC-e de teste — só em homologação. Devolve o que a SEFAZ respondeu (autorizada ou o motivo).
  emitirNfceTeste: () => req('/fiscal/sefaz/teste-homologacao', { method: 'POST', body: '{}' }),
  // Tributos aproximados (Lei 12.741): que tabela do IBPT vale e o token OPCIONAL do lojista
  // (mig 292). A leitura traz só os 4 últimos caracteres do token; a escrita guarda cifrado.
  tributosAprox: () => req('/fiscal/tributos-aprox'),
  salvarTokenIbpt: (token: string) =>
    req('/fiscal/tributos-aprox/token', { method: 'PUT', body: JSON.stringify({ token }) }),
  removerTokenIbpt: () => req('/fiscal/tributos-aprox/token', { method: 'DELETE' }),
  emitirNfce: (comandaId: string) =>
    req(`/fiscal/comandas/${comandaId}/emitir`, { method: 'POST', body: '{}' }),
  notasFiscais: () => req('/fiscal/notas'),
  notaFiscal: (id: string) => req(`/fiscal/notas/${id}`),
  // Vendas com duas notas autorizadas, e o cancelamento por substituição (prazo de 168 h).
  duplicidadesFiscais: () => req('/fiscal/duplicidades'),
  contingenciaFiscal: () => req('/fiscal/contingencia'),
  transmitirContingencia: () => req('/fiscal/contingencia/transmitir', { method: 'POST' }),
  cancelarPorSubstituicao: (id: string, justificativa?: string) =>
    req(`/fiscal/notas/${id}/cancelar-substituicao`, {
      method: 'POST',
      body: JSON.stringify({ justificativa }),
    }),
  // Numeração sem nota (lacunas) e pedido de inutilização — exigência do Ajuste SINIEF 19/16.
  lacunasFiscais: (serie?: number) => req(`/fiscal/lacunas${serie ? `?serie=${serie}` : ''}`),
  inutilizacoesFiscais: () => req('/fiscal/inutilizacoes'),
  inutilizarFaixa: (dto: {
    serie: number;
    numeroInicial: number;
    numeroFinal: number;
    justificativa: string;
  }) => req('/fiscal/inutilizar', { method: 'POST', body: JSON.stringify(dto) }),
  // Consulta a situação da nota na SEFAZ (resolve a que ficou "pendente").
  consultarNota: (id: string) => req(`/fiscal/notas/${id}/consultar`, { method: 'POST', body: '{}' }),
  cancelarNota: (id: string, justificativa: string) =>
    req(`/fiscal/notas/${id}/cancelar`, {
      method: 'POST',
      body: JSON.stringify({ justificativa }),
    }),
  estoqueItens: () => req('/estoque/itens'),
  atualizarItem: (id: string, body: Record<string, unknown>) =>
    req(`/estoque/itens/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  // Produtos do estoque: lista fechada de unidades, exclusão (com o exame antes) e planilha.
  estoqueUnidades: () => req('/estoque/unidades-medida') as Promise<{ unidades: string[]; apelidos?: Record<string, string> }>,
  exclusaoDoItem: (id: string) =>
    req(`/estoque/itens/${id}/exclusao`) as Promise<{ id: string; nome: string; pode: boolean; motivos: string[]; comoResolver: string[] }>,
  excluirItem: (id: string) => req(`/estoque/itens/${id}`, { method: 'DELETE' }),
  importarProdutosPrevia: (file: File) =>
    uploadFile('/estoque/itens/importar/previa', file) as unknown as Promise<any>,
  importarProdutos: (body: Record<string, unknown>) =>
    req('/estoque/itens/importar', { method: 'POST', body: JSON.stringify(body) }),
  exportarProdutos: (formato: 'xlsx' | 'csv', ids?: string[]) =>
    req('/estoque/itens/exportar', { method: 'POST', body: JSON.stringify({ formato, ids }) }) as Promise<{
      filename: string;
      mime: string;
      base64: string;
      produtos: number;
    }>,
  estoqueCategorias: () => req('/estoque/categorias-item'),
  criarEstoqueCategoria: (body: Record<string, unknown>) =>
    req('/estoque/categorias-item', { method: 'POST', body: JSON.stringify(body) }),
  removerEstoqueCategoria: (id: string) =>
    req(`/estoque/categorias-item/${id}`, { method: 'DELETE' }),
  // Cozinha em estações (entrega 1): as telas de KDS da loja e os produtos que cada uma mostra.
  kdsTelas: () => req('/producao/kds/telas'),
  // Os avisos que este KDS recebe (onda 2 da auditoria do KDS, mig 408): só os tipos que mudaram (ausente fica).
  salvarKdsAvisos: (id: string, avisos: Record<string, boolean>) =>
    req(`/producao/kds/${id}/avisos`, { method: 'PUT', body: JSON.stringify({ avisos }) }) as Promise<{
      id: string;
      avisos: Record<string, boolean>;
      mudou: boolean;
    }>,
  // Como este KDS abre (mig 547): Configurações › Produção & KDS › Telas de KDS. Só as opções que mudaram (ausente fica);
  // `null` = deixar o aparelho escolher. Presidente; gerente só com a permissão "Como cada KDS abre" (o servidor confere).
  salvarKdsAbertura: (id: string, abertura: import('./abertura-do-kds').AberturaEscolhida | null) =>
    req(`/producao/kds/${id}/abertura`, { method: 'PUT', body: JSON.stringify({ abertura }) }) as Promise<{
      id: string;
      abertura: import('./abertura-do-kds').AberturaDoKds | null;
      mudou: boolean;
    }>,
  // Os códigos do teclado do KDS (mig 599): Configurações › Produção & KDS › Ajustes do KDS. Só os que mudaram (ausente fica);
  // vazio = desligado. Presidente; gerente só com a permissão "Como cada KDS abre" (o servidor confere).
  kdsCodigos: () => req('/producao/kds/codigos') as Promise<{ codigos: import('./codigos-do-kds').CodigosDoKds }>,
  salvarKdsCodigos: (codigos: Partial<import('./codigos-do-kds').CodigosDoKds>) =>
    req('/producao/kds/codigos', { method: 'PUT', body: JSON.stringify({ codigos }) }) as Promise<{
      codigos: import('./codigos-do-kds').CodigosDoKds;
      mudou: boolean;
    }>,
  // "Liberar com a senha do gerente" na tela do KDS (quem está logado): a senha de um gerente ou do presidente libera as
  // opções configuradas, só nesta tela e até fechar.
  kdsLiberarTela: (id: string, senha: string) =>
    req(`/producao/kds/${id}/liberar-tela`, { method: 'POST', body: JSON.stringify({ senha }) }) as Promise<{ liberadoPor: string }>,
  // A Rota da cozinha (onda 2 da auditoria do KDS, mig 410): a ordem das etapas e o "vai para" de cada KDS da loja.
  kdsRota: () => req('/producao/kds/rota') as Promise<import('./rota-cozinha').Rota>,
  // `base` = a rota como a tela a leu ao começar a edição: o servidor recusa (409) se ela mudou depois (KDS-R2-09).
  salvarKdsRota: (body: {
    etapas: { nome: string; kds: string[] }[];
    vai: Record<string, string | null>;
    base?: { etapas: { nome: string; kds: string[] }[]; vai: Record<string, string | null> };
  }) =>
    req('/producao/kds/rota', { method: 'PUT', body: JSON.stringify(body) }) as Promise<import('./rota-cozinha').Rota>,
  // "Por onde o pedido passa?": o roteamento de verdade de um produto nesta loja.
  kdsRotaSimular: (produtoId: string) =>
    req(`/producao/kds/rota/simular?produtoId=${encodeURIComponent(produtoId)}`) as Promise<{
      produto: { id: string; nome: string };
      vaiParaProducao: boolean;
      estacoes: boolean;
      caminhos: { inicio: string; passos: string[] }[];
      impressoras: { id: string; nome: string; padrao: boolean }[];
      /** A via de produção espera o KDS avançar (impressão adiada) — a mesma regra da venda (KDS-R1-30). Ausente = sai na venda. */
      papelEsperaOKds?: boolean;
      /**
       * O que cada opção do produto ACRESCENTA ao caminho (KDS-R1-50): os KDS que começam e o papel a mais, pelo mesmo roteamento
       * da venda com a opção escolhida. Ausente (servidor antigo) ou vazio = nenhuma opção muda o caminho.
       */
      porOpcao?: {
        opcao: { id: string; nome: string; grupo: string };
        caminhos: { inicio: string; passos: string[] }[];
        impressoras: { id: string; nome: string; padrao: boolean }[];
      }[];
      /** Opções do produto além das que o simulador confere (o limite dele). */
      opcoesDeFora?: number;
      /**
       * O caminho em cada canal, quando o do balcão e o da entrega diferem (21/12/2026: cada KDS recebe só o canal dele). Os
       * campos de cima são os do balcão. Ausente = o mesmo caminho nos dois.
       */
      porCanal?: {
        canal: 'balcao' | 'delivery';
        estacoes: boolean;
        caminhos: { inicio: string; passos: string[] }[];
        impressoras: { id: string; nome: string; padrao: boolean }[];
        papelEsperaOKds?: boolean;
        porOpcao?: {
          opcao: { id: string; nome: string; grupo: string };
          caminhos: { inicio: string; passos: string[] }[];
          impressoras: { id: string; nome: string; padrao: boolean }[];
        }[];
      }[];
    }>,
  // A faixa da pausa no KDS: os canais pausados agora na loja (onda 2 da auditoria do KDS).
  kdsPausas: () =>
    req('/delivery/pausas/kds') as Promise<{
      canais: { canal: string; nome: string; ate: string; fimDoDia?: boolean; motivo?: string | null }[];
      avisoMinutos: number;
    }>,
  kdsProdutos: (id: string) => req(`/producao/kds/${id}/produtos`),
  salvarKdsProdutos: (id: string, produtoIds: string[]) =>
    req(`/producao/kds/${id}/produtos`, { method: 'PUT', body: JSON.stringify({ produtoIds }) }),
  // Cozinha em estações (entrega 2): o lugar do KDS no fluxo e o KDS de despacho.
  salvarKdsFluxo: (id: string, body: { papel: 'estacao' | 'despacho'; proximoKdsId: string | null }) =>
    req(`/producao/kds/${id}/fluxo`, { method: 'PUT', body: JSON.stringify(body) }),
  kdsDespacho: (id: string, canal?: string) =>
    req(`/producao/kds/${id}/despacho${canal && canal !== 'todos' ? `?canal=${encodeURIComponent(canal)}` : ''}`),
  // `revisao` = a do pedido que a tela mostrava (a da fila do despacho — KDS-R6-01): o pedido alterado depois da leitura volta 409.
  // No "Entregue ao entregador" do pedido de entrega da loja (AE-8): `entregadorId` (quem leva) OU `semEntregador: true` (só o
  // pedido pago). A resposta traz `despacho` com o que aconteceu com o pedido do canal (o que não deu, com o motivo).
  kdsDespachoAcao: (
    id: string,
    body: {
      comandaId: string;
      acao: 'pronto' | 'entregue';
      forcar?: boolean;
      senha?: string;
      revisao?: string;
      entregadorId?: string;
      semEntregador?: true;
    },
  ) =>
    req(`/producao/kds/${id}/despacho`, { method: 'POST', body: JSON.stringify(body) }) as Promise<{
      ok: true;
      situacao?: string;
      cartoes?: number;
      despacho?: { ok: boolean; jaFeito?: boolean; entregadorNome: string | null; code?: string | null; erro?: string } | null;
    }>,
  // Os entregadores do "Quem leva?" do KDS de despacho (AE-8), com o que está em rota com cada um.
  kdsDespachoEntregadores: (id: string) =>
    req(`/producao/kds/${id}/despacho/entregadores`) as Promise<{ entregadores: EntregadorParaDespacho[] }>,
  // Produção (Fase F1)
  producaoFila: (setorId?: string, unidadeId?: string, canal?: string, equipamentoId?: string) => {
    const p = new URLSearchParams();
    if (setorId) p.set('setorId', setorId);
    if (unidadeId) p.set('unidadeId', unidadeId);
    if (canal) p.set('canal', canal);
    if (equipamentoId) p.set('equipamentoId', equipamentoId);
    const q = p.toString();
    return req(`/producao/fila${q ? `?${q}` : ''}`);
  },
  // `de` = a etapa que a tela viu (o servidor só avança se o cartão ainda está nela). Se a tela é o KDS de entrega quem diz
  // é o cadastro do `equipamentoId`, não a tela (auditoria do KDS, 11/11/2026). `escopo` só vai quando o KDS escolhido é o
  // de entrega — o servidor novo ignora; o servidor da loja ainda sem o `.zip` precisa dele para concluir.
  // `revisao` = o conteúdo que a tela mostrava (o `alteradoEm` do cartão; null = sem alteração — KDS-R6-01): o cartão alterado
  // depois da leitura volta 409 e a tela relê.
  // `lado` = a metade da tela dividida em que o cartão estava (23/12/2026): cada metade é uma bancada, e ele fica gravado na
  // passagem do cartão. Só vai com a tela dividida; o servidor da loja ainda sem o `.zip` ignora.
  producaoAvancar: (id: string, equipamentoId?: string, de?: string, escopo?: 'entrega', revisao?: string | null, lado?: 'par' | 'impar') =>
    req(`/producao/pedidos/${id}/avancar`, {
      method: 'POST',
      body: JSON.stringify({ equipamentoId, de, escopo, ...(revisao !== undefined ? { revisao } : {}), ...(lado ? { lado } : {}) }),
    }),
  // Pedido alterado (mig 362): "Visto" no cartão — o aviso grande e o som param, o item tirado sai do cartão.
  producaoVisto: (id: string, evento?: string) =>
    req(`/producao/pedidos/${id}/visto`, { method: 'POST', body: JSON.stringify(evento ? { evento } : {}) }),
  // O KDS físico pelo token do aparelho (16/11/2026): a empresa, a loja e o KDS saem do aparelho no servidor. A resposta
  // traz também `aparelho` (17/11/2026): o nome do cadastro e o IP com que o aparelho chegou ao servidor (cabeçalho).
  kdsAparelhoFila: (tokenAparelho: string, canal?: string): Promise<{ pedidos?: any[]; cores?: any; aparelho?: AparelhoDaFila }> =>
    reqAparelho(`/producao/aparelho/fila${canal ? `?canal=${encodeURIComponent(canal)}` : ''}`, tokenAparelho),
  kdsAparelhoAvancar: (tokenAparelho: string, id: string, de?: string, revisao?: string | null, lado?: 'par' | 'impar') =>
    reqAparelho(`/producao/aparelho/pedidos/${encodeURIComponent(id)}/avancar`, tokenAparelho, {
      method: 'POST',
      body: JSON.stringify({ de, ...(revisao !== undefined ? { revisao } : {}), ...(lado ? { lado } : {}) }),
    }),
  // "Liberar com a senha do gerente" no KDS físico (mig 547): o KDS sai do token.
  kdsAparelhoLiberarTela: (tokenAparelho: string, senha: string) =>
    reqAparelho('/producao/aparelho/liberar-tela', tokenAparelho, { method: 'POST', body: JSON.stringify({ senha }) }) as Promise<{
      liberadoPor: string;
    }>,
  kdsAparelhoVisto: (tokenAparelho: string, id: string, evento?: string) =>
    reqAparelho(`/producao/aparelho/pedidos/${encodeURIComponent(id)}/visto`, tokenAparelho, {
      method: 'POST',
      body: JSON.stringify(evento ? { evento } : {}),
    }),
  // Limpa a fila do KDS num só request (o servidor avança todos) — evita o 429.
  // `ids` = os cartões que a tela mostra (só eles saem). `cartoes` (KDS-R1-43) = cada um com a etapa, a estação e a revisão
  // que a tela viu: o que mudou depois da leitura fica e volta como parado. Os dois juntos: a API antiga lê só `ids`.
  producaoLimparFila: (body: {
    canal?: string;
    setorId?: string;
    equipamentoId?: string;
    ids?: string[];
    cartoes?: { id: string; de: string; destino: string | null; revisao: string | null }[];
  }) => req('/producao/fila/limpar', { method: 'POST', body: JSON.stringify(body) }),
  // Histórico do KDS (auditoria): quem limpou a fila, cancelou, mudou etapas/destinos/alertas.
  producaoHistorico: () => req('/producao/historico'),
  // Os avisos GUARDADOS do rodapé (onda 3 da auditoria do KDS, mig 412): o urgente que espera o "Ciente" (a tela
  // recarregada recupera), o "Ciente" que vale para todas as telas e o histórico (24 h por padrão, até 90 dias).
  // `kds` e `tipos` (KDS-R2-07): o servidor filtra QUAL KDS e QUAIS avisos esta tela recebe ANTES do limite — antes a tela
  // descartava depois, e 50 avisos de outra estação escondiam o urgente desta.
  kdsAvisosPendentes: (o: { kds?: string | null; tipos?: string[] } = {}) => {
    const qs = new URLSearchParams();
    if (o.kds) qs.set('kds', o.kds);
    if (o.tipos) qs.set('tipos', o.tipos.join(','));
    const s = qs.toString();
    return req(`/kds/avisos/pendentes${s ? `?${s}` : ''}`);
  },
  kdsAvisoCiente: (id: string, kdsId?: string | null) =>
    req(`/kds/avisos/${id}/ciente`, { method: 'POST', body: JSON.stringify(kdsId ? { kdsId } : {}) }),
  // Rodada 4, KDS-R4-10: o filtro e a régua da tela (o KDS e os tipos que ela recebe) vão ANTES da página; `antes` = a seguinte.
  kdsAvisosHistorico: (
    horas?: number,
    o: { kds?: string | null; tipos?: string[]; situacao?: string; antes?: string | null } = {},
  ) => {
    const qs = new URLSearchParams();
    if (horas) qs.set('horas', String(horas));
    if (o.kds) qs.set('kds', o.kds);
    if (o.tipos) qs.set('tipos', o.tipos.join(','));
    if (o.situacao) qs.set('situacao', o.situacao);
    if (o.antes) qs.set('antes', o.antes);
    const s = qs.toString();
    return req(`/kds/avisos/historico${s ? `?${s}` : ''}`);
  },
  // Fase E — roteamento: define o próximo KDS da cadeia (ao avançar o card migra).
  setProximoKds: (id: string, proximoKdsId: string | null) =>
    req(`/equipamento/${id}/proximo-kds`, { method: 'PATCH', body: JSON.stringify({ proximoKdsId }) }),
  // Motor de alertas do KDS (Fase B) — cadastro + disparo manual.
  kdsAlertas: () => req('/kds/alertas'),
  kdsAlertaCriar: (body: Record<string, unknown>) =>
    req('/kds/alertas', { method: 'POST', body: JSON.stringify(body) }),
  kdsAlertaAtualizar: (id: string, body: Record<string, unknown>) =>
    req(`/kds/alertas/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  kdsAlertaRemover: (id: string) => req(`/kds/alertas/${id}`, { method: 'DELETE' }),
  kdsAlertaDisparar: (body: Record<string, unknown>) =>
    req('/kds/alertas/disparar', { method: 'POST', body: JSON.stringify(body) }),
  // "Testar" um alerta cadastrado: dispara ESTE alerta, com a loja e os KDS dele (onda 2 da auditoria do KDS, mig 409).
  kdsAlertaTestar: (id: string) =>
    req(`/kds/alertas/${id}/testar`, { method: 'POST', body: '{}' }) as Promise<{ ok: boolean; kds: string[] | null }>,
  senhaConfig: (unidadeId?: string) =>
    req(`/producao/senha/config${unidadeId ? `?unidadeId=${unidadeId}` : ''}`),
  setSenhaPeriodo: (periodo: string, unidadeId?: string) =>
    req('/producao/senha/config', {
      method: 'PUT',
      body: JSON.stringify({ periodo, unidadeId }),
    }),
  producaoPedidos: (unidadeId?: string) =>
    req(`/producao/pedidos${unidadeId ? `?unidadeId=${unidadeId}` : ''}`),
  cancelarPedidoProducao: (id: string, motivo?: string) =>
    req(`/producao/pedidos/${id}/cancelar`, {
      method: 'POST',
      body: JSON.stringify({ motivo }),
    }),
  destinosProduto: (id: string) => req(`/producao/produtos/${id}/destinos`),
  setDestinosProduto: (id: string, equipamentoIds: string[]) =>
    req(`/producao/produtos/${id}/destinos`, {
      method: 'PUT',
      body: JSON.stringify({ equipamentoIds }),
    }),
  destinosSetor: (id: string) => req(`/producao/setores/${id}/destinos`),
  setDestinosSetor: (id: string, equipamentoIds: string[]) =>
    req(`/producao/setores/${id}/destinos`, {
      method: 'PUT',
      body: JSON.stringify({ equipamentoIds }),
    }),
  kdsCores: (unidadeId?: string) =>
    req(`/producao/cores${unidadeId ? `?unidadeId=${unidadeId}` : ''}`),
  setKdsCores: (body: Record<string, unknown>) =>
    req('/producao/cores', { method: 'PUT', body: JSON.stringify(body) }),
  vendaBalcao: (body: Record<string, unknown>) =>
    req('/vendas/balcao', { method: 'POST', body: JSON.stringify(body) }),
  // Atacado (mig 185): preview do split imediato/encomenda por item.
  previewAtacado: (itens: { produtoId: string; quantidade: number; variacaoId?: string; complementos?: string[] }[]) =>
    req('/vendas/atacado/preview', { method: 'POST', body: JSON.stringify({ itens }) }),
  produtoComplementos: (produtoId: string) =>
    req(`/produtos/${produtoId}/complementos`),
  criarGrupoComplemento: (produtoId: string, body: Record<string, unknown>) =>
    req(`/produtos/${produtoId}/complementos/grupos`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  criarOpcaoComplemento: (grupoId: string, body: Record<string, unknown>) =>
    req(`/produtos/complementos/grupos/${grupoId}/opcoes`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  removerGrupoComplemento: (grupoId: string) =>
    req(`/produtos/complementos/grupos/${grupoId}`, { method: 'DELETE' }),
  produtoFaixas: (id: string) => req(`/produtos/${id}/faixas`),
  setProdutoFaixas: (id: string, faixas: unknown[]) =>
    req(`/produtos/${id}/faixas`, { method: 'PUT', body: JSON.stringify({ faixas }) }),
  removerOpcaoComplemento: (opcaoId: string) =>
    req(`/produtos/complementos/opcoes/${opcaoId}`, { method: 'DELETE' }),
  vendasConfig: () => req('/vendas/config'),
  setCancelamentoLivre: (ativo: boolean) =>
    req('/vendas/config/cancelamento-livre', {
      method: 'POST',
      body: JSON.stringify({ ativo }),
    }),
  vendasCupons: (): Promise<CupomDoBalcao[]> => req('/vendas/cupons'),
  vendasCupom: (id: string) => req(`/vendas/cupons/${id}`),
  // Todas as vendas do balcão com a senha ("42", "B-42"), a mais nova primeiro.
  buscarCuponsSenha: (senha: string): Promise<CupomDoBalcao[]> => req(`/vendas/cupons/busca?${new URLSearchParams({ senha, lista: '1' })}`),
  reimprimirCupom: (id: string, equipamentoId?: string | null) =>
    req(`/vendas/cupons/${id}/reimprimir`, { method: 'POST', body: JSON.stringify({ equipamentoId: equipamentoId ?? null }) }),
  cancelarVenda: (id: string, body: Record<string, unknown>) =>
    req(`/vendas/comandas/${id}/cancelar`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  // O pedido de cancelamento de quem não cancela sozinho (mig 626): pedir, a lista em aberto, e recusar ou desistir.
  pedidosDeCancelamento: (): Promise<PedidoDeCancelamento[]> => req('/vendas/cupons/pedidos-de-cancelamento'),
  pedirCancelamentoDaVenda: (id: string, motivo: string) =>
    req(`/vendas/cupons/${id}/pedir-cancelamento`, { method: 'POST', body: JSON.stringify({ motivo }) }),
  tirarPedidoDeCancelamento: (id: string) => req(`/vendas/cupons/${id}/tirar-pedido-de-cancelamento`, { method: 'POST' }),
  // As partes de cada item da venda do balcão, para marcar a perda do cancelamento (o lanche, a batata, a bebida do trio).
  partesDaPerdaVenda: (id: string): Promise<ItemComPartesDaPerda[]> => req(`/vendas/cupons/${id}/perda/partes`),
  // Mesas (Fase F2)
  mesas: (unidadeId?: string) =>
    req(`/vendas/mesas${unidadeId ? `?unidadeId=${unidadeId}` : ''}`),
  abrirMesa: (body: Record<string, unknown>) =>
    req('/vendas/mesas', { method: 'POST', body: JSON.stringify(body) }),
  mesa: (id: string) => req(`/vendas/mesas/${id}`),
  abrirComandaNaMesa: (id: string, body: Record<string, unknown>) =>
    req(`/vendas/mesas/${id}/comandas`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  fecharMesa: (id: string, body: Record<string, unknown>) =>
    req(`/vendas/mesas/${id}/fechar`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  // Delivery (Fase H)
  deliveryPedidos: () => req('/delivery/pedidos'),
  // O recado do cliente à entrega que chegou pelo chat do iFood e da 99 sem entregador marcado (F2b da Q9, mig 571): os abertos
  // da loja em uso e o "Visto". No servidor da loja a leitura pede à nuvem e, sem ela, volta `lido: false` (a tela guarda a última).
  recadosDaEntrega: (): Promise<{ lido: boolean; recados: RecadoNaLoja[]; motivo?: string }> => req('/delivery/recados-da-entrega'),
  vistoNoRecado: (id: string): Promise<{ ok: true; id: string; jaEstava: boolean; vistoEm: string; vistoPor: string | null }> =>
    req(`/delivery/recados-da-entrega/${encodeURIComponent(id)}/visto`, { method: 'POST', body: '{}' }),
  // Frente 2c — fila da loja p/ o painel do atendente. A rota nova é servida TAMBÉM pelo servidor da loja (que pede à
  // nuvem, onde o app do entregador entra na fila); a antiga (só nuvem) fica de reserva para API ainda não atualizada.
  filaEntregadores: async (): Promise<{ entregadores: any[]; semConexao?: boolean }> => {
    try {
      return await req('/delivery/entregadores-ao-vivo/fila');
    } catch {
      const antiga: any = await req('/entregador/fila');
      return { entregadores: Array.isArray(antiga) ? antiga : [] };
    }
  },
  // Frente 4 — relatório por período, da loja em uso; `todas` = o total das lojas (só o presidente; REL-R1-05).
  relatorioEntregas: (inicio: string, fim: string, todas?: boolean) =>
    req(`/entregador/relatorio?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`, daRede(todas)),
  // `mesmoNaLoja` (ERR-1921): o pedido já está com o servidor da loja (409 `PEDIDO_NA_LOJA`) e a pessoa, avisada, aceita por aqui.
  aceitarDelivery: (id: string, o?: { mesmoNaLoja?: boolean }) =>
    req(`/delivery/pedidos/${id}/aceitar`, { method: 'POST', body: JSON.stringify(o?.mesmoNaLoja ? { mesmoNaLoja: true } : {}) }),
  avancarDelivery: (id: string, body?: Record<string, unknown>) =>
    req(`/delivery/pedidos/${id}/avancar`, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),
  // `reaproveitado` (mig 128): insumo já baixado voltou ao estoque (true) ou virou perda (false).
  // `perdaItens`: na perda, os itens marcados como perdidos (perda parcial, 28/10/2026); ausente = o pedido inteiro.
  // `naoRetirou` (mig 629): "O cliente não veio buscar" — só ele conta para a classificação de quem não busca.
  cancelarDelivery: (
    id: string,
    motivo?: string,
    senha?: string,
    reaproveitado?: boolean,
    perdaItens?: ItemDaPerdaMarcado[] | null,
    naoRetirou?: boolean,
  ) =>
    req(`/delivery/pedidos/${id}/cancelar`, {
      method: 'POST',
      body: JSON.stringify({ motivo, senha, reaproveitado, ...(perdaItens ? { perdaItens } : {}), ...(naoRetirou ? { naoRetirou: true } : {}) }),
    }),
  // A retirada que ninguém busca (mig 629): a espera e o cliente de um pedido, "Esperar mais 10 min", e Clientes › Retiradas não
  // buscadas (a lista e a decisão de liberar ou bloquear, com o motivo).
  // Quanto volta ao cliente pelo Pix se este pedido for cancelado (`aviso-do-pix.tsx`).
  voltaNoPixDoPedido: (id: string): Promise<{ voltaNoPix: number | null }> => req(`/delivery/pedidos/${id}/volta-no-pix`),
  retiradaDoPedido: (id: string) => req(`/delivery/pedidos/${id}/retirada`),
  esperarMaisRetirada: (id: string) => req(`/delivery/pedidos/${id}/retirada/esperar`, { method: 'POST', body: '{}' }),
  retiradasNaoBuscadas: () => req('/delivery/retirada/nao-buscadas'),
  decidirRetirada: (dto: { telefone: string; unidadeId?: string | null; situacao: 'liberado' | 'bloqueado'; motivo: string }) =>
    req('/delivery/retirada/nao-buscadas/decidir', { method: 'POST', body: JSON.stringify(dto) }),
  // "Registrar perda" do pedido que o canal, o cliente ou o sistema cancelou.
  registrarPerdaDelivery: (id: string, itens: ItemDaPerdaMarcado[], senha: string) =>
    req(`/delivery/pedidos/${id}/perda`, { method: 'POST', body: JSON.stringify({ itens, senha }) }),
  retornarDelivery: (id: string) =>
    req(`/delivery/pedidos/${id}/retornar`, { method: 'POST', body: '{}' }),
  // "Voltar pedido" (coluna Finalizado) — exige senha de gestor.
  voltarDelivery: (id: string, senha: string) =>
    req(`/delivery/pedidos/${id}/voltar`, { method: 'POST', body: JSON.stringify({ senha }) }),
  // Etiquetas de validade (Fase 5, mig 136) — rota /etiquetas-validade (a /etiquetas
  // é o rótulo de escala, outro módulo).
  etiquetaTemplate: () => req('/etiquetas-validade/template'),
  salvarEtiquetaTemplate: (body: Record<string, unknown>) =>
    req('/etiquetas-validade/template', { method: 'PUT', body: JSON.stringify(body) }),
  etiquetaFontes: () => req('/etiquetas-validade/fontes'),
  // `soVivas` = só as fechadas e em uso, da que vence primeiro para a última (aba Etiquetas).
  // `pagina` (EST-R4-06): a busca, a situação e a página no SERVIDOR — a resposta vem com o total e as contagens. Sem ela, a de sempre.
  etiquetasValidade: (soVivas = false, pagina?: { busca?: string; filtro?: string; limite?: number; apos?: string }) => {
    const q = new URLSearchParams();
    if (soVivas) q.set('situacao', 'vivas');
    if (pagina?.busca) q.set('busca', pagina.busca);
    if (pagina?.filtro) q.set('filtro', pagina.filtro);
    if (pagina?.limite) q.set('limite', String(pagina.limite));
    if (pagina?.apos) q.set('apos', pagina.apos);
    const s = q.toString();
    return req('/etiquetas-validade' + (s ? `?${s}` : ''));
  },
  criarEtiqueta: (body: Record<string, unknown>) =>
    req('/etiquetas-validade', { method: 'POST', body: JSON.stringify(body) }),
  lerEtiqueta: (codigo: string, chave?: string) =>
    req('/etiquetas-validade/ler', { method: 'POST', body: JSON.stringify({ codigo, ...(chave ? { chave } : {}) }) }),
  buscarEtiqueta: (codigo: string) =>
    req('/etiquetas-validade/buscar', { method: 'POST', body: JSON.stringify({ codigo }) }),
  abrirEtiqueta: (id: string) => req(`/etiquetas-validade/${id}/abrir`, { method: 'POST', body: '{}' }),
  finalizarEtiqueta: (id: string) => req(`/etiquetas-validade/${id}/finalizar`, { method: 'POST', body: '{}' }),
  perdaEtiqueta: (id: string, quantidade?: number) =>
    req(`/etiquetas-validade/${id}/perda`, { method: 'POST', body: JSON.stringify({ quantidade }) }),
  // Desligamento + contador (Fase 4, mig 135)
  contadores: () => req('/contadores'),
  salvarContador: (body: Record<string, unknown>) =>
    req('/contadores', { method: 'PUT', body: JSON.stringify(body) }),
  removerContador: (id: string) => req(`/contadores/${id}`, { method: 'DELETE' }),
  desligarColaborador: (id: string, body: Record<string, unknown>) =>
    req(`/colaboradores/${id}/desligar`, { method: 'POST', body: JSON.stringify(body) }),
  // Pedidos de manutenção (Fase 3, mig 134)
  manutencaoLista: () => req('/manutencao'),
  manutencaoCriar: (body: Record<string, unknown>) =>
    req('/manutencao', { method: 'POST', body: JSON.stringify(body) }),
  manutencaoDelegar: (id: string, responsavelId: string) =>
    req(`/manutencao/${id}/delegar`, { method: 'POST', body: JSON.stringify({ responsavelId }) }),
  manutencaoStatus: (id: string, status: string, motivo?: string) =>
    req(`/manutencao/${id}/status`, { method: 'POST', body: JSON.stringify({ status, motivo }) }),
  manutencaoDecisao15d: (id: string, decisao: string) =>
    req(`/manutencao/${id}/decisao-15d`, { method: 'POST', body: JSON.stringify({ decisao }) }),
  manutencaoExcluir: (id: string, motivo: string) =>
    req(`/manutencao/${id}/excluir`, { method: 'POST', body: JSON.stringify({ motivo }) }),
  // Hub Retirada / Encomendas (Fase 1, mig 132)
  // Linha do tempo do pedido (marcos + o que foi enviado ao canal e ao cliente) e as falhas de
  // envio das últimas 24 h, para o aviso do painel.
  pedidoLinhaDoTempo: (id: string) => req(`/delivery/pedidos/${id}/linha-do-tempo`),
  falhasDeEnvio: () => req('/delivery/envios/falhas'),
  retiradaPedidos: () => req('/delivery/retirada'),
  // "Cheguei" na retirada (mig 354): as chegadas da loja em uso que ainda esperam o cliente, com o ajuste (o aviso em
  // qualquer tela lê daqui; desligado, a lista vem vazia).
  retiradaChegadas: () => req('/delivery/retirada/chegadas'),
  // Aviso do PDV: pedidos do totem em dinheiro sem pagar há mais de 8 min.
  totemAguardandoPagamento: () => req('/delivery/totem/aguardando-pagamento'),
  // Encomendas agrupadas por data (mig 186). data opcional (YYYY-MM-DD) filtra uma data.
  encomendasPorData: (data?: string) =>
    req(`/delivery/encomendas${data ? `?data=${encodeURIComponent(data)}` : ''}`),
  entregarBalcao: (id: string, corpo: CorpoDoRecebimento = {}) =>
    req(`/delivery/pedidos/${id}/entregar`, { method: 'POST', body: JSON.stringify(corpo) }),
  // Totem GoGeM (modo "após pagamento"): recebe o dinheiro e manda pra produção (sem concluir).
  receberPagamentoTotem: (id: string, corpo: CorpoDoRecebimento) =>
    req(`/delivery/pedidos/${id}/receber-pagamento`, { method: 'POST', body: JSON.stringify(corpo) }),
  // Gestor alterna o modo de produção do totem (true = só após pagamento).
  setTotemModo: (aposPagamento: boolean) =>
    req('/delivery/totem-modo', {
      method: 'POST',
      body: JSON.stringify({ aposPagamento }),
    }),
  // Gestor: o pedido JÁ PAGO do totem sai da lista quando a cozinha marca pronto (true) ou
  // fica até o "Entregar" (false).
  setTotemConcluiPronto: (concluiAoFicarPronto: boolean) =>
    req('/delivery/totem-conclui-pronto', {
      method: 'POST',
      body: JSON.stringify({ concluiAoFicarPronto }),
    }),
  avisarProntoDelivery: (id: string) =>
    req(`/delivery/pedidos/${id}/avisar-pronto`, { method: 'POST', body: '{}' }),
  // O entregador não consegue falar com o cliente: o cliente recebe pelo WhatsApp (Bloco 3).
  semContatoDelivery: (id: string) => req(`/delivery/pedidos/${id}/sem-contato`, { method: 'POST', body: '{}' }),
  // Pedido igual (mig 360): a equipe confirmou com o cliente que são dois pedidos — o aviso sai do painel e do KDS.
  confirmarPedidoRepetido: (id: string) =>
    req(`/delivery/pedidos/${id}/repetido/confirmar`, { method: 'POST', body: '{}' }),
  // Pedido alterado (mig 362): `idAlteracao` (um por "Salvar") faz a mesma alteração mandada duas vezes entrar uma vez;
  // `trocoPara` ausente mantém o troco, null = sem troco.
  alterarDelivery: (id: string, body: Record<string, unknown>) =>
    req(`/delivery/pedidos/${id}/alterar`, { method: 'POST', body: JSON.stringify(body) }),
  // EP-9 (mig 557): a prévia do "Tirar e devolver" da equipe — o valor que volta no Pix pelos itens marcados (a conta é do
  // servidor, a mesma do atendente). `aplica: false` = a devolução automática não vale (salvar como sempre).
  previaDevolucaoPixDelivery: (id: string, remover: string[]) =>
    req(`/delivery/pedidos/${id}/devolucao-pix/previa`, { method: 'POST', body: JSON.stringify({ remover }) }) as Promise<
      | { aplica: false }
      | { aplica: true; ok: false; motivo: string; mensagem: string }
      | { aplica: true; ok: true; valor: number; desconto: number; provedor: string | null; totalDepois: number }
    >,
  // O histórico das alterações do pedido: o que mudou, antes → agora, as vias que saíram e se a cozinha viu.
  alteracoesDelivery: (id: string) => req(`/delivery/pedidos/${id}/alteracoes`),
  reimprimirDelivery: (id: string, equipamentoId?: string | null) =>
    req(`/delivery/pedidos/${id}/reimprimir`, { method: 'POST', body: JSON.stringify({ equipamentoId: equipamentoId ?? null }) }),
  despacharDelivery: (id: string, body?: Record<string, unknown>) =>
    req(`/delivery/pedidos/${id}/despachar`, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  // "Liberar o pedido" que o cliente está alterando pelo WhatsApp (mig 517, TR-4): a senha de quem libera e o motivo.
  liberarAlteracaoDelivery: (id: string, body: { senha: string; motivo: string }) =>
    req(`/delivery/pedidos/${id}/liberar-alteracao`, { method: 'POST', body: JSON.stringify(body) }) as Promise<{
      ok: true;
      liberadas: number;
      liberadoPor?: string;
      mensagem?: string;
    }>,
  finalizarDelivery: (id: string, body?: CorpoDoRecebimento) =>
    req(`/delivery/pedidos/${id}/finalizar`, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  // Confirma a entrega por código: o do iFood/99 (validado no canal) e, desde 07/12/2026, o de 4 dígitos da entrega da loja.
  // Código certo → "entregue"; a conclusão segue no `finalizarDelivery`.
  confirmarCodigoDelivery: (id: string, codigo: string) =>
    req(`/delivery/pedidos/${id}/confirmar-codigo`, { method: 'POST', body: JSON.stringify({ codigo }) }),
  // A entrega SEM o código do cliente (07/12/2026): o presidente sem senha; os outros, com a senha de um gerente.
  entregueSemCodigoDelivery: (id: string, senha?: string): Promise<{ ok: true; jaFeito?: boolean }> =>
    req(`/delivery/pedidos/${id}/entregue-sem-codigo`, { method: 'POST', body: JSON.stringify(senha ? { senha } : {}) }),
  itensDelivery: (id: string) => req(`/delivery/pedidos/${id}/itens`),
  // As partes de cada item do pedido, para marcar a perda do cancelamento (o servidor da loja de versão antiga não tem a
  // rota: quem chama volta à lista de `itensDelivery`, só com o item inteiro).
  partesDaPerdaDelivery: (id: string): Promise<ItemComPartesDaPerda[]> => req(`/delivery/pedidos/${id}/perda/partes`),
  entregadoresDelivery: () => req('/delivery/entregadores'),
  // ── O acerto do entregador e o "Quem leva?" (frente 2, `mockups/regem-acerto-entregador.html`, AE-1 a AE-15) ──
  // Os entregadores do "Quem leva?" do Painel: "na loja" ou com o que está em rota com cada um.
  entregadoresParaDespacho: () => req('/delivery/entregadores-para-despacho') as Promise<EntregadorParaDespacho[]>,
  // O que cada pedido a despachar tem a receber na porta, com a mesma conta do acerto (V74). Até 50 de uma vez.
  aReceberParaDespacho: (ids: string[]) =>
    req(`/delivery/despacho/a-receber?${new URLSearchParams({ pedidos: ids.join(',') }).toString()}`) as Promise<{
      pedidos: AReceberDoPedido[];
    }>,
  // Despachar um ou vários pedidos com quem leva (`entregadorId` nulo = "Sem entregador (de fora)", só o pago). `de` = a etapa
  // que a tela viu: o pedido que mudou no meio volta com o motivo, sem derrubar os outros.
  despacharVarios: (pedidos: { id: string; de: 'confirmado' | 'pronto' }[], entregadorId: string | null) =>
    req('/delivery/despachar-varios', { method: 'POST', body: JSON.stringify({ pedidos, entregadorId }) }) as Promise<RespostaDoDespachoDeVarios>,
  // O pedido oferecido ao MEI prestador (frente 5 da contratação): a última oferta de cada pedido (até 50), oferecer e desistir.
  ofertasDosPedidos: (ids: string[]) =>
    req(`/delivery/ofertas?${new URLSearchParams({ pedidos: ids.join(',') }).toString()}`).then(ofertasNoFormato),
  oferecerPedido: (pedidoId: string, colaboradorId: string) =>
    req('/delivery/ofertas', { method: 'POST', body: JSON.stringify({ pedidoId, colaboradorId }) }) as Promise<{ oferta: Oferta; jaFeito?: boolean }>,
  desistirDaOferta: (id: string) => req(`/delivery/ofertas/${id}/cancelar`, { method: 'POST' }) as Promise<{ oferta: Oferta; jaFeito?: boolean }>,
  // "É do Carlos": o pedido que saiu sem entregador (ou com o errado) passa para quem levou. `de` = quem a tela mostrava (409).
  trocarEntregadorDelivery: (id: string, body: { entregadorId: string; de: string | null }) =>
    req(`/delivery/pedidos/${id}/trocar-entregador`, { method: 'POST', body: JSON.stringify(body) }) as Promise<{
      ok: true;
      jaFeito?: boolean;
      entregadorNome: string | null;
    }>,
  // O que cada entregador tem em aberto com a loja (o fechamento, o "Fechar turno" e o seletor do "Receber do entregador").
  acertoResumo: () => req('/delivery/acerto/resumo') as Promise<ResumoDoAcerto>,
  // A gaveta do acerto de um entregador: as comandas dele, a soma por forma, as que saíram sem entregador e o pago com ele.
  acertoDoEntregador: (id: string) => req(`/delivery/acerto/entregador/${id}`) as Promise<AcertoDoEntregador>,
  // Receber as comandas marcadas, de uma vez: cada uma com a versão que a tela mostrou e o código do cliente (se houver); a
  // senha de um gerente, uma vez, para as que vieram sem o código. A resposta diz o que foi feito com cada uma (V150).
  acertoReceber: (body: { entregadorId: string; comandas: { pedidoId: string; versao: string; codigo: string | null }[]; senha: string | null }) =>
    req('/delivery/acerto/receber', { method: 'POST', body: JSON.stringify(body) }) as Promise<RespostaDoRecebimento>,
  // "Imprimir o acerto": a folha do lote recebido (até 30 dias), na impressora do caixa.
  acertoImprimir: (lote: string) =>
    req('/delivery/acerto/imprimir', { method: 'POST', body: JSON.stringify({ lote }) }) as Promise<{ enfileirados: number; aviso?: string | null }>,
  // Os pedidos do dia e do turno (AE-15): hoje, outro dia ou um turno do caixa de entregas, com os filtros e a página — da
  // loja em uso; `todas` = o total das lojas (só o presidente, como os outros relatórios — V48).
  relatorioPedidosDelivery: (q: ConsultaDoRelatorio, limite: number, todas?: boolean) =>
    req(
      `/delivery/relatorio/pedidos?${new URLSearchParams({ ...camposDaConsulta(q), limite: String(limite) }).toString()}`,
      daRede(todas),
    ) as Promise<RelatorioDePedidos>,
  // "Imprimir a lista": todos os pedidos do filtro, montados no servidor, na impressora do caixa (a mesma loja da tela).
  relatorioPedidosImprimir: (q: ConsultaDoRelatorio, todas?: boolean) =>
    req('/delivery/relatorio/pedidos/imprimir', { method: 'POST', body: JSON.stringify(camposDaConsulta(q)), ...daRede(todas) }) as Promise<{
      enfileirados: number;
      aviso?: string | null;
    }>,
  bairrosDelivery: () => req('/delivery/bairros'),
  deliveryMapaCalor: (dias: number, todas?: boolean) => req(`/delivery/mapa-calor?dias=${dias}`, daRede(todas)),
  // Conexão PC ↔ servidor (só no edge): o endereço do servidor na rede (gestão) e a presença do PC
  // (o app aberto avisa a cada 30 s; com o terminal pareado, o PC fica "conectado agora").
  edgeRede: () => req('/edge/rede'),
  // Leva a versão desta tela: o ícone do servidor mostra o caixa que ficou aberto na versão anterior.
  edgePresenca: () => req('/edge/presenca', { method: 'POST', body: JSON.stringify(VERSAO_DA_TELA ? { versao: VERSAO_DA_TELA } : {}) }),
  // Atualização do servidor local (só no edge; gestão)
  edgeAtualizacaoStatus: () => req('/edge/atualizacao/status'),
  edgeVerificarAtualizacao: () => req('/edge/atualizacao/verificar', { method: 'POST', body: '{}' }),
  // forcar = instalar mesmo com a loja operando / versão já revertida; agendarPara = ISO (null cancela).
  edgeAplicarAtualizacao: (opts: { forcar?: boolean; agendarPara?: string | null } = {}) =>
    req('/edge/atualizacao/aplicar', { method: 'POST', body: JSON.stringify(opts) }),
  edgeReverterAtualizacao: () => req('/edge/atualizacao/reverter', { method: 'POST', body: '{}' }),
  edgeInstalador: () => req('/edge/instalador'),
  edgeRestaurarStatus: () => req('/edge/restaurar/status'),
  edgeRestaurar: () => req('/edge/restaurar', { method: 'POST', body: '{}' }),
  atendimentos: () => req('/atendimento'),
  // Central de atendimento (Onda 1): a fila da loja em uso, os resolvidos de hoje, a equipe do "Passar" e as ações do caso.
  // Com os recados para a abertura (mig 379): a tela os mostra à parte; servidor antigo ignora o parâmetro.
  atendimentoFila: () => req('/atendimento/fila?comRecados=1'),
  atendimentoResolvidos: () => req('/atendimento/fila/resolvidos'),
  atendimentoEquipe: () => req('/atendimento/equipe'),
  atendimentoPegar: (id: string) => req(`/atendimento/${id}/pegar`, { method: 'POST', body: '{}' }),
  atendimentoPassar: (id: string, para: string | null) =>
    req(`/atendimento/${id}/passar`, { method: 'POST', body: JSON.stringify({ para }) }),
  atendimentoAguardar: (id: string, aguardando: boolean) =>
    req(`/atendimento/${id}/aguardar`, { method: 'POST', body: JSON.stringify({ aguardando }) }),
  // A TRIAGEM (mig 534): "Mudar o nível" com o motivo e o nível que o diálogo mostrou (`visto` — mudou no meio, 409
  // `NIVEL_MUDOU`); os ajustes da loja em uso (gerente e presidente — o servidor confere).
  atendimentoMudarNivel: (id: string, nivel: number, motivo: string, visto: number) =>
    req(`/atendimento/${id}/nivel`, { method: 'POST', body: JSON.stringify({ nivel, motivo, visto }) }),
  // O caso "Devolver R$ X no Pix" (mig 557, a devolução que não saiu): a devolução do caso e as ações da equipe.
  atendimentoDevolucaoPix: (id: string) => req(`/atendimento/${id}/devolucao-pix`) as Promise<{ devolucao: DevolucaoDoCaso | null }>,
  atendimentoAgirNaDevolucaoPix: (id: string, body: { acao: 'conferir' | 'ja_devolvi' | 'tentar_de_novo'; outroMeio?: boolean; senha?: string }) =>
    req(`/atendimento/${id}/devolucao-pix`, { method: 'POST', body: JSON.stringify(body) }) as Promise<{
      ok: true;
      feito: string;
      banco?: LeituraDoBancoDaDevolucao;
      devolucao: DevolucaoDoCaso;
    }>,
  atendimentoTriagem: () => req('/atendimento/triagem'),
  salvarAtendimentoTriagem: (dto: Record<string, unknown>) => req('/atendimento/triagem', { method: 'PUT', body: JSON.stringify(dto) }),
  // "Conversas agora" (ponte do chat): as conversas que o robô atende, e "Assumir a conversa" (o caso nasce com quem assumiu).
  atendimentoConversasAgora: () => req('/atendimento/conversas-agora'),
  // A conversa do pedido do iFood e da 99 (o botão do Painel do Delivery): o caso aberto dele, ou a conversa sem caso.
  atendimentoConversaDoPedido: (pedidoId: string) => req(`/atendimento/conversa-do-pedido/${encodeURIComponent(pedidoId)}`),
  // No WhatsApp vai junto o nome do perfil (o caso nasce com ele).
  atendimentoAssumirConversa: (canal: string, chave: string, nome?: string | null) =>
    req('/atendimento/conversas-agora/assumir', { method: 'POST', body: JSON.stringify({ canal, chave, ...(nome ? { nome } : {}) }) }),
  // NÚMEROS DO ATENDIMENTO (item 8): o placar, as reclamações por motivo e produto e quanto custou (gerente e presidente;
  // `todas` = o presidente somando as lojas); os casos atrás de um número; e o "O que aconteceu?" do caso.
  atendimentoNumeros: (periodo: string, todas?: boolean) => req(`/atendimento/numeros?periodo=${encodeURIComponent(periodo)}`, daRede(todas)),
  // O DESEMPENHO DO ATENDENTE VIRTUAL (fase D1, `regem-desempenho-atendente.html`): a parte "Atendente virtual" dos Números
  // e a lista de cada gaveta. `de`/`ate` só no "Personalizar" (dia e hora na hora da loja, "2026-11-29T19:00").
  atendimentoDesempenho: (p: { periodo: string; de?: string; ate?: string }, todas?: boolean) =>
    req(`/atendimento/numeros/atendente?${consultaDoDesempenho(p).toString()}`, daRede(todas)),
  atendimentoDesempenhoLista: (qual: 'equipe' | 'mudancas' | 'pedidos', p: { periodo: string; de?: string; ate?: string }, todas?: boolean) => {
    const c = consultaDoDesempenho(p);
    c.set('qual', qual);
    return req(`/atendimento/numeros/atendente/lista?${c.toString()}`, daRede(todas));
  },
  atendimentoNumerosCasos: (periodo: string, filtro: { motivo?: string; produto?: string }, todas?: boolean) => {
    const p = new URLSearchParams({ periodo });
    if (filtro.motivo) p.set('motivo', filtro.motivo);
    if (filtro.produto) p.set('produto', filtro.produto);
    return req(`/atendimento/numeros/casos?${p.toString()}`, daRede(todas));
  },
  // INSTAGRAM DIRECT (mig 377): o estado da conta (gerente e presidente), o endereço do login do Instagram, desconectar;
  // a conversa do caso e a resposta da gestão (nas duas pontas — no servidor da loja, pela nuvem).
  instagramEstado: () => req('/atendimento/instagram'),
  instagramConectar: () => req('/atendimento/instagram/conectar', { method: 'POST', body: '{}' }),
  instagramDesconectar: () => req('/atendimento/instagram', { method: 'DELETE' }),
  // O Messenger da página do Facebook (mig 386): conectar (o login do Facebook), escolher a página (com mais de uma),
  // desconectar, o estado e a conversa do caso.
  messengerEstado: () => req('/atendimento/messenger'),
  messengerConectar: () => req('/atendimento/messenger/conectar', { method: 'POST', body: '{}' }),
  messengerPaginas: () => req('/atendimento/messenger/paginas'),
  messengerEscolher: (paginaId: string) => req('/atendimento/messenger/escolher', { method: 'POST', body: JSON.stringify({ paginaId }) }),
  messengerDesconectar: () => req('/atendimento/messenger', { method: 'DELETE' }),
  atendimentoMessenger: (id: string) => req(`/atendimento/${id}/messenger`),
  atendimentoResponderMessenger: (id: string, texto: string) =>
    req(`/atendimento/${id}/messenger`, { method: 'POST', body: JSON.stringify({ texto }) }),
  atendimentoInstagram: (id: string) => req(`/atendimento/${id}/instagram`),
  atendimentoResponderInstagram: (id: string, texto: string) =>
    req(`/atendimento/${id}/instagram`, { method: 'POST', body: JSON.stringify({ texto }) }),
  // Os comentários dos posts do Instagram (F6, mig 384): a lista (filtro + página), responder no post, no Direct (a privada
  // da Meta, uma só), esconder/mostrar e o comentário do caso.
  atendimentoComentarios: (filtro: string, antes?: string | null) =>
    req(`/atendimento/instagram/comentarios?filtro=${encodeURIComponent(filtro)}${antes ? `&antes=${encodeURIComponent(antes)}` : ''}`),
  atendimentoComentarioResponder: (id: string, texto: string) =>
    req(`/atendimento/instagram/comentarios/${id}/responder`, { method: 'POST', body: JSON.stringify({ texto }) }),
  atendimentoComentarioPrivada: (id: string, texto: string) =>
    req(`/atendimento/instagram/comentarios/${id}/privada`, { method: 'POST', body: JSON.stringify({ texto }) }),
  atendimentoComentarioEsconder: (id: string, esconder: boolean) =>
    req(`/atendimento/instagram/comentarios/${id}/esconder`, { method: 'POST', body: JSON.stringify({ esconder }) }),
  atendimentoComentarioDoCaso: (casoId: string) => req(`/atendimento/${casoId}/instagram-comentario`),
  // As marcações do Instagram (mig 387): a lista (o @ da loja no post de outra pessoa e a menção no story), publicar o
  // comentário da equipe e ignorar.
  atendimentoMarcacoes: (antes?: string | null) => req(`/atendimento/instagram/marcacoes${antes ? `?antes=${encodeURIComponent(antes)}` : ''}`),
  atendimentoMarcacaoPublicar: (id: string, texto: string) =>
    req(`/atendimento/instagram/marcacoes/${id}/publicar`, { method: 'POST', body: JSON.stringify({ texto }) }),
  atendimentoMarcacaoIgnorar: (id: string) => req(`/atendimento/instagram/marcacoes/${id}/ignorar`, { method: 'POST' }),
  atendimentoOQueAconteceu: (id: string) => req(`/atendimento/${id}/o-que-aconteceu`),
  atendimentoMarcarOQueAconteceu: (id: string, body: { motivo: string | null; produtos: string[] }) =>
    req(`/atendimento/${id}/o-que-aconteceu`, { method: 'PUT', body: JSON.stringify(body) }),
  // O copiloto (mig 376): se o botão aparece (ligado na empresa e disponível na distribuição) e a sugestão de resposta
  // do caso — só a nuvem; a sugestão volta para a caixa de escrever, nada é enviado.
  atendimentoCopiloto: () => req('/atendimento/copiloto'),
  // Treinar o atendente (F4, mig 382): a conversa de teste com o MESMO robô da loja (nada sai para clientes; chamar a
  // equipe, recados e pedidos viram simulação) e o que ele aprendeu (pergunta → resposta, por assunto). Só a nuvem; só
  // gerente e presidente (o servidor confere).
  atendimentoTesteCriar: (body: { canal: 'whatsapp' | 'direct' | 'chat'; foraDoHorario: boolean }) =>
    req('/atendimento/teste', { method: 'POST', body: JSON.stringify(body) }),
  atendimentoTeste: (id: string) => req(`/atendimento/teste/${id}`),
  atendimentoTesteMensagem: (id: string, texto: string) =>
    req(`/atendimento/teste/${id}/mensagem`, { method: 'POST', body: JSON.stringify({ texto }) }),
  atendimentoConhecimento: () => req('/atendimento/conhecimento'),
  atendimentoConhecimentoCriar: (body: { assunto: string; pergunta: string; resposta: string; origem: 'teste' | 'caso' | 'manual' }) =>
    req('/atendimento/conhecimento', { method: 'POST', body: JSON.stringify(body) }),
  atendimentoConhecimentoEditar: (id: string, body: { assunto?: string; pergunta?: string; resposta?: string }) =>
    req(`/atendimento/conhecimento/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  atendimentoConhecimentoApagar: (id: string) => req(`/atendimento/conhecimento/${id}`, { method: 'DELETE' }),
  atendimentoSugerir: (id: string, body: { mensagens: { de: string; texto: string }[]; prontas: string[] }) =>
    req(`/atendimento/${id}/sugestao`, { method: 'POST', body: JSON.stringify(body) }),
  // O pedido ligado ao caso (30/12/2026, a tela limpa): as horas, o endereço, os itens e como o cliente paga; `pedido: null` = sem pedido.
  atendimentoPedidoDoCaso: (id: string) => req(`/atendimento/${id}/pedido`),
  // Os outros pedidos e as reclamações de quem está no caso (31/12/2026).
  atendimentoHistoricoDoCliente: (id: string) => req(`/atendimento/${id}/historico`),
  // Avisar o entregador pelo caso (mig 391): o entregador do pedido, os avisos e o que ele respondeu no app; e o aviso.
  atendimentoEntregador: (id: string) => req(`/atendimento/${id}/entregador`),
  atendimentoAvisarEntregador: (id: string, body: { motivo: string; nota?: string }) =>
    req(`/atendimento/${id}/entregador`, { method: 'POST', body: JSON.stringify(body) }),
  // O chat do iFood e da 99 dentro do caso (ponte do chat, Etapa 2): a conversa do pedido e a resposta pela ponte.
  atendimentoChat: (id: string) => req(`/atendimento/${id}/chat`),
  atendimentoResponderChat: (id: string, texto: string) =>
    req(`/atendimento/${id}/chat`, { method: 'POST', body: JSON.stringify({ texto }) }),
  // Disputa do iFood (PR 2): a resposta (aceitar, recusar, propor — com a senha de gerente/presidente) e a foto do cliente.
  atendimentoResponderDisputa: (id: string, body: Record<string, unknown>) =>
    req(`/atendimento/${id}/disputa`, { method: 'POST', body: JSON.stringify(body) }),
  // Avaliação do iFood (06/11/2026): a resposta da loja (pública no iFood, uma só; de 10 a 300 caracteres).
  atendimentoResponderAvaliacao: (id: string, texto: string) =>
    req(`/atendimento/${id}/avaliacao`, { method: 'POST', body: JSON.stringify({ texto }) }),
  // A foto vem por fetch (no servidor da loja a sessão é Bearer, que o <img> não manda) e vira um endereço local.
  atendimentoFotoUrl: async (id: string, n: number): Promise<string> => {
    const token = getJwt();
    const res = await fetch(`${apiBase()}/atendimento/${id}/foto/${n}`, {
      credentials: ehEdge() ? 'same-origin' : 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(getUnidadeAtual() ? { 'X-Unidade-Id': getUnidadeAtual() as string } : {}),
      },
    });
    if (!res.ok) throw new Error(`Erro ${res.status} ao abrir a foto`);
    return URL.createObjectURL(await res.blob());
  },
  // Pedido de cancelamento/reembolso do cliente da 99 (PR 3): aceitar ou recusar com o motivo da lista, com a senha.
  // `peloApp: true` = a loja já respondeu pelo app 99Food Parceiros: o caso fecha e nada vai à 99 (ERR-638).
  atendimentoResponderPedido99: (id: string, body: { aceita: boolean; peloApp?: boolean; motivo?: string; motivoId?: string; explicacao?: string; senha: string }) =>
    req(`/atendimento/${id}/pedido99`, { method: 'POST', body: JSON.stringify(body) }),
  // Os ajustes do atendimento (Delivery › Configurações › Atendimento) — só na nuvem, só gerente e presidente. Cada grupo
  // vai com o seu dono: `fila` ("Fila e avisos", mig 353), `ifood` (disputas e chat), `ajuste99` (a 99) e `cheguei`
  // ("Retirada · cliente chegou", mig 354 — da loja em uso); só o que mudou.
  atendimentoAjustes: () => req('/atendimento/ajustes'),
  salvarAtendimentoAjustes: (body: {
    fila?: Record<string, unknown>;
    ifood?: Record<string, unknown>;
    ajuste99?: Record<string, unknown>;
    cheguei?: Record<string, unknown>;
    repetido?: Record<string, unknown>; // pedido igual em até 30 min (mig 360)
    // o som do KDS (mig 362), "O robô faz mudanças simples" (mig 363) e "O robô cobra no Pix o item posto…" (mig 373)
    // + "O atendente devolve no Pix o item tirado de pedido pago" (mig 557; nasce desligado).
    alterado?: {
      som?: string;
      roboMuda?: boolean;
      roboCobraPix?: boolean;
      clienteCancela?: boolean;
      cancelaPorDia?: number | null; // o limite por dia (mig 651); null = sem limite
      roboMudaForma?: boolean;
      roboTrocaNotaCpf?: boolean;
      roboDevolvePix?: boolean;
    };
    // "Gerente no WhatsApp" (mig 375): os liga/desliga do grupo.
    gestorWa?: { ligado?: boolean; decisoes?: boolean; ninguemPegou?: boolean; limiteCentavos?: number | null };
    // "Copiloto" (mig 376): sugerir resposta no caso.
    copiloto?: { ligado: boolean };
  }) =>
    req('/atendimento/ajustes', { method: 'PUT', body: JSON.stringify(body) }),
  // Gerente no WhatsApp (mig 375): o grupo (quem recebe — de cada pessoa só o final do número), o código para o gestor
  // ligar o PRÓPRIO WhatsApp e o desligar de alguém. Só na nuvem, só gerente e presidente.
  whatsappDoGestor: () => req('/atendimento/whatsapp-do-gestor'),
  ligarWhatsappDoGestor: () => req('/atendimento/whatsapp-do-gestor/ligar', { method: 'POST', body: '{}' }),
  desligarWhatsappDoGestor: (colaboradorId: string) =>
    req(`/atendimento/whatsapp-do-gestor/${encodeURIComponent(colaboradorId)}`, { method: 'DELETE' }),
  // O chat oficial do iFood (PR 5): o widget da distribuição e as lojas do iFood da empresa (ou `disponivel: false`).
  atendimentoChatIfood: () => req('/atendimento/chat-ifood'),
  // `oQueAconteceu` (Números do atendimento): o motivo e os produtos marcados no "Resolver" — opcional.
  resolverAtendimento: (id: string, oQueAconteceu?: { motivo: string; produtos: string[] } | null) =>
    req(`/atendimento/${id}/resolver`, { method: 'POST', body: JSON.stringify(oQueAconteceu ? { oQueAconteceu } : {}) }),
  decidirCancelamento: (
    id: string,
    body: { aceita: boolean; senha?: string; motivo?: string; reaproveitado?: boolean; perdaItens?: ItemDaPerdaMarcado[] | null },
  ) => req(`/atendimento/${id}/cancelamento`, { method: 'POST', body: JSON.stringify(body) }),
  // "Mudar o endereço e avisar o entregador" (PR 3b-2): o caso urgente do pedido que já saiu. `taxa`: a do pedido
  // ('manter') ou a da área nova que o Regem calculou ('nova') — nunca um valor digitado.
  atendimentoMudarEnderecoDepoisQueSaiu: (id: string, taxa: 'manter' | 'nova') =>
    req(`/atendimento/${id}/endereco-depois-que-saiu`, { method: 'POST', body: JSON.stringify({ taxa }) }),
  integracoesDelivery: () => req('/delivery/integracoes'),
  // O clique Regem → Orzuni (mig 416): a situação da loja do topo, ligar (devolve a página do Orzuni), a volta e desligar.
  orzuniCliqueSituacao: () => req('/orzuni/clique/situacao'),
  orzuniCliqueIniciar: (body: { mais?: boolean; opcionais?: string[] } = {}) =>
    req('/orzuni/clique/iniciar', { method: 'POST', body: JSON.stringify(body) }) as Promise<{ url: string }>,
  orzuniCliqueConcluir: (volta: { code: string | null; state: string | null; iss: string | null; error: string | null }) =>
    req('/orzuni/clique/concluir', { method: 'POST', body: JSON.stringify(volta) }),
  orzuniCliqueDesligar: () => req('/orzuni/clique/desligar', { method: 'POST' }) as Promise<{ desligada: boolean }>,
  // O clique Regem → DMS Graph (mig 450, G5): a situação da EMPRESA, ligar (devolve a página do Graph), a volta e desligar.
  graphCliqueSituacao: () => req('/graph/clique/situacao'),
  // `pedir` = os recursos novos do "Pedir mais"; sem ele, a primeira ligação.
  graphCliqueIniciar: (pedir?: string[]) =>
    req('/graph/clique/iniciar', { method: 'POST', body: JSON.stringify(pedir?.length ? { pedir } : {}) }) as Promise<{ url: string }>,
  graphCliqueConcluir: (volta: { code: string | null; state: string | null; iss: string | null; error: string | null }) =>
    req('/graph/clique/concluir', { method: 'POST', body: JSON.stringify(volta) }),
  graphCliqueDesligar: () => req('/graph/clique/desligar', { method: 'POST' }) as Promise<{ desligada: boolean }>,
  // O CNPJ da empresa que está sem (GR-8 do DMS Graph): só o presidente, uma vez; trocar é do suporte da DMS.
  empresaInformarCnpj: (cnpj: string) => req('/empresas/cnpj', { method: 'PATCH', body: JSON.stringify({ cnpj }) }) as Promise<{ cnpj: string }>,
  salvarIntegracao: (body: Record<string, unknown>) =>
    req('/delivery/integracoes', { method: 'PUT', body: JSON.stringify(body) }),
  // Testa a conexão do gateway de PIX (Mercado Pago, PagBank, Rede). Vazio = o servidor usa o salvo.
  // Na Rede, `token` é a chave de integração e `clientId` o PV.
  testarGatewayPix: (canal: string, token?: string, clientId?: string) =>
    req(`/delivery/integracoes/${canal}/testar-pix`, {
      method: 'POST',
      body: JSON.stringify({ token: token || undefined, clientId: clientId || undefined }),
    }),
  // Gateway de PIX primário (o outro é fallback)
  getPixPrioritario: () => req('/delivery/pix-prioritario'),
  setPixPrioritario: (gateway: string) =>
    req('/delivery/pix-prioritario', { method: 'PATCH', body: JSON.stringify({ gateway }) }),
  // Cardápio Web (API Aberta) — modo chave X-API-KEY.
  cardapioWebStatus: () => req('/integracoes/cardapio-web/status'),
  cardapioWebSalvarChave: (body: Record<string, unknown>) =>
    req('/integracoes/cardapio-web/chave', { method: 'POST', body: JSON.stringify(body) }),
  cardapioWebPuxar: () => req('/integracoes/cardapio-web/puxar', { method: 'POST', body: '{}' }),
  cardapioWebImportarCatalogo: () =>
    req('/integracoes/cardapio-web/importar-catalogo', { method: 'POST', body: '{}' }),
  cardapioWebExportarCatalogo: () =>
    req('/integracoes/cardapio-web/exportar-catalogo', { method: 'POST', body: '{}' }),
  cardapioWebExportarTeste: () =>
    req('/integracoes/cardapio-web/exportar-teste', { method: 'POST', body: '{}' }),
  // 99Food / DiDi Food — produção: app_id/app_secret são GLOBAIS (env do servidor);
  // o lojista só autoriza a loja pelo link (getUrl) e confirma o vínculo.
  food99Status: () => req('/integracoes/99food/status'),
  food99Conectar: () => req('/integracoes/99food/conectar', { method: 'POST', body: '{}' }),
  food99Vincular: (appShopId?: string) =>
    req('/integracoes/99food/vincular', { method: 'POST', body: JSON.stringify({ appShopId: appShopId ?? '' }) }),
  // INT-R1-93: a recusa diz QUAL candidata (o id e a versão que o cartão mostrou) — `corpoDaRecusaDa99` em `lib/vinculo-da-99.ts`.
  food99RecusarBind: (corpo: { appShopId: string; recebidoEm?: number }) =>
    req('/integracoes/99food/recusar-bind', { method: 'POST', body: JSON.stringify(corpo) }),
  food99LojasAutorizadas: () => req('/integracoes/99food/lojas-autorizadas'),
  food99Token: () => req('/integracoes/99food/token'),
  food99CardapioTeste: () => req('/integracoes/99food/cardapio-teste', { method: 'POST', body: '{}' }),
  food99ExportarCatalogo: () => req('/integracoes/99food/exportar-catalogo', { method: 'POST', body: '{}' }),
  food99SalvarCredenciais: (body: Record<string, unknown>) =>
    req('/integracoes/99food/credenciais', { method: 'POST', body: JSON.stringify(body) }),
  food99Puxar: (orderId: string) =>
    req('/integracoes/99food/puxar', { method: 'POST', body: JSON.stringify({ orderId }) }),
  // Liga o recebimento de cancelamento/reembolso do cliente (shop/apply/set).
  food99AplicarSet: (body?: { cancel?: boolean; refund?: boolean }) =>
    req('/integracoes/99food/apply-set', { method: 'POST', body: JSON.stringify(body ?? {}) }),
  // Confirma a entrega self-delivery pelo código do cliente (verifyDeliveryCode → 600).
  food99VerificarEntrega: (orderId: string, codigo: string) =>
    req('/integracoes/99food/verificar-entrega', { method: 'POST', body: JSON.stringify({ orderId, codigo }) }),
  // Anota Aí — token da loja + ID da loja (polling, sem webhook público).
  ifoodSolicitar: () => req('/integracoes/ifood/solicitar', { method: 'POST', body: '{}' }),
  ifoodDesativar: () => req('/integracoes/ifood/desativar', { method: 'POST', body: '{}' }),
  ifoodStatus: () => req('/integracoes/ifood/status'),
  anotaaiStatus: () => req('/integracoes/anotaai/status'),
  anotaaiSalvarCredenciais: (body: Record<string, unknown>) =>
    req('/integracoes/anotaai/credenciais', { method: 'POST', body: JSON.stringify(body) }),
  anotaaiPuxar: () => req('/integracoes/anotaai/puxar', { method: 'POST', body: '{}' }),
  anotaaiImportarCatalogo: () => req('/integracoes/anotaai/importar-catalogo', { method: 'POST', body: '{}' }),
  // Telemetria do frontend (erro no navegador) — público; e envio de log sob demanda.
  telemetriaCliente: (body: Record<string, unknown>) =>
    req('/edge/telemetria-cliente', { method: 'POST', body: JSON.stringify(body) }),
  edgeEnviarLogs: () => req('/edge/enviar-logs', { method: 'POST', body: '{}' }),
  // Revenda / frota (edge appliance)
  revendas: () => req('/revenda'),
  criarRevenda: (nome: string) => req('/revenda', { method: 'POST', body: JSON.stringify({ nome }) }),
  emitirTokenAtivacao: (body: Record<string, unknown>) =>
    req('/revenda/token', { method: 'POST', body: JSON.stringify(body) }),
  frotaEdge: () => req('/revenda/frota'),
  ativacaoModulos: (id: string, body: Record<string, unknown>) =>
    req(`/ativacao/${id}/modulos`, { method: 'POST', body: JSON.stringify(body) }),
  ativacaoAcao: (id: string, acao: 'suspender' | 'reativar' | 'revogar' | 'rebind') =>
    req(`/ativacao/${id}/${acao}`, { method: 'POST', body: '{}' }),
  // F3b — trava de instalação (anti-clone): liga/desliga + 2º fator (e-mail/TOTP).
  reauthConfig: (id: string, body: { ativo?: boolean; metodo?: string }) =>
    req(`/ativacao/${id}/reauth`, { method: 'POST', body: JSON.stringify(body) }),
  reauthTotpIniciar: (id: string) =>
    req(`/ativacao/${id}/reauth/totp/iniciar`, { method: 'POST', body: '{}' }),
  reauthTotpConfirmar: (id: string, codigo: string) =>
    req(`/ativacao/${id}/reauth/totp/confirmar`, { method: 'POST', body: JSON.stringify({ codigo }) }),
  reauthMoves: (id: string) => req(`/ativacao/${id}/reauth/moves`),
  // F9 (C) — self-service do C&O: gerencia o PRÓPRIO edge e cadastra o app
  // autenticador (2º fator do anti-clone). Escopado ao tenant do token (presidente).
  meuServidor: () => req('/minha-loja/servidor'),
  meuTotpIniciar: () => req('/minha-loja/reauth/totp/iniciar', { method: 'POST', body: '{}' }),
  meuTotpConfirmar: (codigo: string) =>
    req('/minha-loja/reauth/totp/confirmar', { method: 'POST', body: JSON.stringify({ codigo }) }),
  // WhatsApp da loja (Evolution)
  whatsappConectar: () => req('/whatsapp/conectar', { method: 'POST', body: '{}' }),
  whatsappStatus: () => req('/whatsapp/status'),
  // Escolha do provedor de WhatsApp (Evolution x API oficial da Meta). O GET devolve
  // tambem o TEXTO dos termos, para a tela exibir exatamente o que sera auditado.
  whatsappProvedor: () => req('/whatsapp/provedor'),
  whatsappProvedorDefinir: (body: any) =>
    req('/whatsapp/provedor', { method: 'POST', body: JSON.stringify(body) }),
  whatsappCloudDesvincular: () => req('/whatsapp/cloud/vinculo', { method: 'DELETE' }),
  whatsappCloudVerificarNumero: (phoneNumberId: string) =>
    req(`/whatsapp/cloud/verificar-numero?phoneNumberId=${encodeURIComponent(phoneNumberId)}`),
  whatsappCloudTemplates: () => req('/whatsapp/cloud/templates'),
  // Gestão LOCAL de templates da API oficial (Opção B, mig 227).
  whatsappTemplatesLocais: () => req('/whatsapp/cloud/templates/locais'),
  whatsappTemplatesAnalytics: (desde?: string, ate?: string) =>
    req(`/whatsapp/cloud/templates/analytics${desde || ate ? `?${new URLSearchParams({ ...(desde ? { desde } : {}), ...(ate ? { ate } : {}) }).toString()}` : ''}`),
  // WhatsApp › Uso e gasto (mig 444, só o presidente): o gasto que a Meta informa, do que a nuvem guardou.
  // Financeiro › Banco e repasses (R1 da versão 8 do Mister, mig 499): só o presidente (o servidor recusa os outros).
  bancoRepasses: (q: Record<string, string>) => req(`/banco-repasses?${new URLSearchParams(q).toString()}`),
  bancoConferirExtrato: (file: File) => uploadFile('/banco-repasses/importar/conferir', file) as unknown as Promise<unknown>,
  // A gravação leva a LOJA e o VÍNCULO da prévia (FIN-R9-01, rodada 9): o seletor de loja é um só para todas as abas, e a do
  // cabeçalho podia ser a que outra aba escolheu depois — o servidor grava na loja da prévia ou devolve 409 (conferir de novo).
  bancoImportarExtrato: (file: File, previa?: { loja?: string; vinculo?: string }) =>
    uploadFile(
      '/banco-repasses/importar',
      file,
      Object.fromEntries(Object.entries(previa ?? {}).filter((x): x is [string, string] => typeof x[1] === 'string' && !!x[1])),
    ) as unknown as Promise<{
      novos: number;
      repetidos: number;
      recusados: number;
      buraco: { de: string; ate: string } | null;
      /** As correções do banco aplicadas e as exclusões registradas (FIN-R3-08, rodada 6). */
      corrigidos?: number;
      exclusoes?: number;
      /** O saldo do arquivo ficou gravado, ou conflitou com o já gravado na mesma posição (FIN-R7-01, rodada 7). */
      saldo?: boolean;
      saldoConflito?: { gravado: number; arquivo: number | null } | null;
    }>,
  bancoClassificar: (id: string, body: { tipo?: string | null; lembrar?: boolean }) =>
    req(`/banco-repasses/lancamentos/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  // O que a 99 informou de um repasse semanal (R4a, mig 549): as partes somadas da fatura de cada pedido. Só o presidente.
  bancoRepasse99: (id: string) => req(`/banco-repasses/repasses-99/${encodeURIComponent(id)}`) as Promise<RepasseDa99>,
  whatsappGasto: (q: Record<string, string>) => req(`/whatsapp/gasto${Object.keys(q).length ? `?${new URLSearchParams(q).toString()}` : ''}`),
  // "Tentar de novo": lê a Meta agora (não antes de 2 minutos da última tentativa) e devolve o resumo.
  // G3: o custo estimado de uma campanha antes de enviar (presidente e gerente; o mês e os alertas só ao presidente).
  whatsappGastoEstimativa: (mensagens: number, categoria: string) =>
    req(`/whatsapp/gasto/estimativa?${new URLSearchParams({ mensagens: String(mensagens), categoria }).toString()}`),
  whatsappGastoLer: (q: Record<string, string>) =>
    req(`/whatsapp/gasto/ler${Object.keys(q).length ? `?${new URLSearchParams(q).toString()}` : ''}`, { method: 'POST' }),
  whatsappTemplateSalvar: (body: any) =>
    req('/whatsapp/cloud/templates/salvar', { method: 'POST', body: JSON.stringify(body) }),
  whatsappTemplateSubmeter: (id: string) =>
    req(`/whatsapp/cloud/templates/${encodeURIComponent(id)}/submeter`, { method: 'POST', body: '{}' }),
  whatsappTemplatesSincronizar: () =>
    req('/whatsapp/cloud/templates/sincronizar', { method: 'POST', body: '{}' }),
  whatsappModelosRegem: () => req('/whatsapp/cloud/modelos-regem', { method: 'POST', body: '{}' }),
  whatsappModelosUtilidade: () => req('/whatsapp/cloud/modelos-utilidade', { method: 'POST', body: '{}' }),
  whatsappTemplateRemover: (id: string) =>
    req(`/whatsapp/cloud/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // Embedded Signup (Fase 3 frente 2): config pública (App ID + Config ID) + finalizar.
  whatsappEmbeddedConfig: () => req('/whatsapp/cloud/embedded-config'),
  whatsappEmbeddedSignup: (body: { code?: string; phoneNumberId?: string; wabaId?: string; papel?: string; coexistence?: boolean }) =>
    req('/whatsapp/cloud/embedded-signup', { method: 'POST', body: JSON.stringify(body) }),
  whatsappRegistrarNumero: (body: { papel: string; pin: string }) =>
    req('/whatsapp/cloud/registrar-numero', { method: 'POST', body: JSON.stringify(body) }),
  whatsappLimite: () => req('/whatsapp/cloud/limite'),
  // Números por PAPEL × PROVEDOR (mig 225): principal (chatbot só responde) + marketing.
  whatsappNumeros: () => req('/whatsapp/numeros'),
  whatsappNumeroSalvar: (body: any) =>
    req('/whatsapp/numeros', { method: 'POST', body: JSON.stringify(body) }),
  whatsappNumeroRemover: (papel: string) =>
    req(`/whatsapp/numeros/${encodeURIComponent(papel)}`, { method: 'DELETE' }),
  whatsappDesconectar: () => req('/whatsapp/desconectar', { method: 'DELETE' }),
  whatsappVincular: (instancia: string) =>
    req('/whatsapp/vincular', { method: 'POST', body: JSON.stringify({ instancia }) }),
  whatsappDiagnostico: () => req('/whatsapp/diagnostico'),
  // Inbox (sobre a instância Evolution do robô)
  // `busca` (22/12/2026): o nome ou o número em TODO o histórico (o servidor devolve só as que casam); vazio = a lista de sempre.
  whatsappConversas: (busca?: string, init?: RequestInit) =>
    req(busca ? `/whatsapp/conversas?busca=${encodeURIComponent(busca)}` : '/whatsapp/conversas', init),
  whatsappHistoricoConfig: () => req('/whatsapp/historico-config'),
  whatsappHistoricoConfigSalvar: (retencaoDias: number) =>
    req('/whatsapp/historico-config', { method: 'POST', body: JSON.stringify({ retencaoDias }) }),
  whatsappMensagens: (jids: string) => req(`/whatsapp/mensagens?jids=${encodeURIComponent(jids)}`),
  // A foto da equipe ao cliente (Fase 2 do protótipo `regem-foto-na-conversa.html`): o JPG já reduzido na tela, em base64.
  whatsappEnviarFoto: (numero: string, foto: string, legenda?: string) =>
    req('/whatsapp/enviar-foto', { method: 'POST', body: JSON.stringify({ numero, foto, ...(legenda ? { legenda } : {}) }) }),
  whatsappEnviar: (jid: string, texto: string) =>
    req('/whatsapp/enviar', { method: 'POST', body: JSON.stringify({ jid, texto }) }),
  // `minutos`: por quanto tempo o robô fica calado (0 = até alguém retomar; ausente = o tempo da loja).
  whatsappPausarConversa: (numero: string, pausar: boolean, minutos?: number) =>
    req('/whatsapp/pausar-conversa', {
      method: 'POST',
      body: JSON.stringify({ numero, pausar, ...(minutos !== undefined ? { minutos } : {}) }),
    }),
  // Por quanto tempo o robô fica calado depois que o atendente assume (mig 342). Salvar é só pela nuvem.
  whatsappRoboConfig: () => req('/whatsapp/robo-config'),
  whatsappRoboConfigSalvar: (pausaMinutos: number) =>
    req('/whatsapp/robo-config', {
      method: 'POST',
      body: JSON.stringify({ pausaMinutos }),
    }),
  // O aviso automático de atraso ao cliente (mig 347): o que não vem fica como estava.
  whatsappAvisoAtrasoSalvar: (dto: { avisoAtraso?: boolean; avisoAtrasoToleranciaMin?: number }) =>
    req('/whatsapp/robo-config', {
      method: 'POST',
      body: JSON.stringify(dto),
    }),
  // O lembrete do pedido que ficou pela metade no robô (mig 349): só o liga/desliga.
  whatsappLembreteCarrinhoSalvar: (lembreteCarrinho: boolean) =>
    req('/whatsapp/robo-config', {
      method: 'POST',
      body: JSON.stringify({ lembreteCarrinho }),
    }),
  // O cliente da 99 pelo WhatsApp da loja (mig 388): só o liga/desliga.
  whatsappCliente99Salvar: (cliente99Whatsapp: boolean) =>
    req('/whatsapp/robo-config', {
      method: 'POST',
      body: JSON.stringify({ cliente99Whatsapp }),
    }),
  // "Pedir avaliação" depois da entrega (mig 365): só os campos que mudaram (o ausente mantém). Ler vem no robo-config.
  whatsappAvaliacaoSalvar: (body: {
    ativa?: boolean;
    link?: string | null;
    texto?: string;
    depoisMin?: number;
    soSemProblema?: boolean;
    aPartirDo?: number;
    deNovoDias?: number;
  }) => req('/whatsapp/avaliacao', { method: 'POST', body: JSON.stringify(body) }),
  // "Pedir uma nota depois da entrega" (mig 453): só os campos que mudaram (o ausente mantém). Ler vem no robo-config.
  whatsappNotaSalvar: (body: { ativa?: boolean; casoAte?: number; prazoDias?: number }) =>
    req('/whatsapp/nota-do-pedido', { method: 'POST', body: JSON.stringify(body) }),
  // Delivery › Avaliações (mig 453): as notas do período (hoje, 7 ou 30 dias) com os números do período inteiro.
  deliveryAvaliacoes: (periodo: string) => req(`/delivery/avaliacoes?${new URLSearchParams({ periodo }).toString()}`),
  // "Chegou tudo certo?" depois da entrega (mig 352): só o liga/desliga.
  whatsappConferirEntregaSalvar: (conferirEntrega: boolean) =>
    req('/whatsapp/robo-config', {
      method: 'POST',
      body: JSON.stringify({ conferirEntrega }),
    }),
  // Mídia de uma mensagem sob demanda (a foto, o áudio, o vídeo, o documento): `{ dataUrl, mime, bytes }`, com o tipo conferido
  // pelos bytes no servidor (`conversa-na-tela.ts`).
  whatsappMidia: (id: string, jid: string, fromMe: boolean) =>
    req(`/whatsapp/midia?id=${encodeURIComponent(id)}&jid=${encodeURIComponent(jid)}&fromMe=${fromMe ? 'true' : 'false'}`),
  // Cardápio pelo WhatsApp (em imagens; o PDF de reserva): lista os ativos (para escolher se >1) e envia. A resposta diz
  // `forma` ('imagem' | 'pdf'), `itens`, e nas imagens `imagens` e `fora` (lib/cardapio-enviado.ts).
  whatsappCardapios: () => req('/whatsapp/cardapios'),
  whatsappEnviarCardapio: (numero: string, cardapioId?: string) =>
    req('/whatsapp/enviar-cardapio', { method: 'POST', body: JSON.stringify({ numero, cardapioId }) }),
  criarPedidoDelivery: (body: Record<string, unknown>) =>
    req('/delivery/pedidos', { method: 'POST', body: JSON.stringify(body) }),
  nfDelivery: (id: string) =>
    req(`/delivery/pedidos/${id}/nf`, { method: 'POST', body: '{}' }),
  // A pausa dos pedidos por canal e por loja (mig 392): o estado, pausar (canais, motivo, tempo) e reabrir um canal.
  deliveryPausas: () => req('/delivery/pausas'),
  deliveryPausar: (body: {
    canais: string[];
    motivo: string;
    motivoTexto?: string;
    /** O cardápio digital e o iFood. */
    tempo?: { minutos?: number; ate?: string };
    /** A 99 (F5): 10, 20 ou 30 min, ou até o fim do dia. */
    tempo99?: { minutos?: number; fimDoDia?: boolean };
  }) => req('/delivery/pausas', { method: 'POST', body: JSON.stringify(body) }),
  deliveryReabrir: (canal: string) =>
    req('/delivery/pausas/reabrir', { method: 'POST', body: JSON.stringify({ canal }) }),
  // "+10 min" / "+30 min" da faixa (F2, mig 393).
  deliveryEstender: (canal: string, minutos: number) =>
    req('/delivery/pausas/estender', { method: 'POST', body: JSON.stringify({ canal, minutos }) }),
  // O tempo estimado automático (F2b do `docs/plano-tempo-estimado.md`, mig 561): o "tempo agora" do painel, o "Está chovendo"
  // (vale 2 h), a causa do episódio, os ajustes da loja (só pela nuvem) e o relatório do modo sombra (só pela nuvem).
  tempoAgora: () => req('/tempo-estimado/agora') as Promise<TempoAgora>,
  tempoChuva: (chovendo: boolean) =>
    req('/tempo-estimado/chuva', { method: 'POST', body: JSON.stringify({ chovendo }) }) as Promise<TempoAgora>,
  tempoCausa: (episodioId: string, corpo: { causa: string; texto?: string }) =>
    req(`/tempo-estimado/episodios/${encodeURIComponent(episodioId)}/causa`, { method: 'PUT', body: JSON.stringify(corpo) }) as Promise<{
      ok: true;
      causa: string;
      causaTexto: string | null;
    }>,
  tempoAjustes: () => req('/tempo-estimado/ajustes') as Promise<AjustesDaLoja>,
  tempoAjustesSalvar: (corpo: Partial<AjustesDoTempo>) =>
    req('/tempo-estimado/ajustes', { method: 'PUT', body: JSON.stringify(corpo) }) as Promise<AjustesDaLoja>,
  tempoSombra: () => req('/tempo-estimado/sombra') as Promise<RelatorioDaSombra>,
  // Status da licença/trial da conta (para o aviso e o paywall).
  licencaStatus: () => req('/licenca/status'),
  // Catálogo de planos (página de assinatura).
  planos: () => req('/planos'),
  // Checkout de assinatura (Stripe) → devolve { url } da página de pagamento.
  assinaturaCheckout: (body: Record<string, unknown>) =>
    req('/assinatura/checkout', { method: 'POST', body: JSON.stringify(body) }),
  // `loja` (opcional): o escopo EXPLÍCITO da leitura e da gravação — o id da loja, ou 'todas' para a rede. Sem ele vale o seletor
  // da tela. IMP-R1-10: o assistente "Novo PC com impressora" grava a regra da loja DO PC, não a do seletor.
  deliveryConfig: (loja?: string) => req('/delivery/config', loja ? { headers: { 'X-Unidade-Id': loja } } : {}),
  setDeliveryConfig: (body: Record<string, unknown>, loja?: string) =>
    req('/delivery/config', { method: 'PUT', body: JSON.stringify(body), ...(loja ? { headers: { 'X-Unidade-Id': loja } } : {}) }),
  // Perfis de cupom efetivos (padrão + override) — Fase 1 do construtor de cupons.
  // Salvar = setDeliveryConfig({ cupomPerfis: { caixa: { campos: [...] }, ... } }).
  cupomPerfis: () => req('/delivery/cupom-perfis'),
  // QR do entregador (Fase 4) — PÚBLICO (sem login), só pelo token do QR.
  despachoInfo: (token: string) => req(`/publico/despacho/${token}`),
  despachoConfirmar: (token: string, body: { entregadorId?: string; entregadorNome?: string }) =>
    req(`/publico/despacho/${token}`, { method: 'POST', body: JSON.stringify(body) }),
  imprimirCupomEntregador: (id: string) =>
    req(`/delivery/pedidos/${id}/cupom-entregador`, { method: 'POST', body: '{}' }),
  // TEF (Fase I)
  tefConfig: () => req('/tef/config'),
  // O que o PDV lê (FIN-R5-02): a maquininha ligada para a LOJA DO TERMINAL (loja → rede → padrão), não a configuração da rede.
  tefConfigDoPdv: () => req('/tef/config/pdv'),
  setTefConfig: (body: Record<string, unknown>) =>
    req('/tef/config', { method: 'PUT', body: JSON.stringify(body) }),
  tefCriar: (body: Record<string, unknown>) =>
    req('/tef/pagamentos', { method: 'POST', body: JSON.stringify(body) }),
  tefGet: (id: string) => req(`/tef/pagamentos/${id}`),
  // A cobrança criada com a chave do PDV, sem criar nada (FIN-R3-01): `{ cobranca: null }` = a criação não chegou.
  tefPorChave: (chave: string) => req(`/tef/pagamentos/chave/${encodeURIComponent(chave)}`),
  tefListar: () => req('/tef/pagamentos'),
  // `soPendente`: o PDV que desistiu da espera cancela SÓ a cobrança que a maquininha não pegou (FIN-R2-25).
  tefCancelar: (id: string, body: { soPendente?: boolean } = {}) =>
    req(`/tef/pagamentos/${id}/cancelar`, { method: 'POST', body: JSON.stringify(body) }),
  tefVincular: (id: string, comandaId: string) =>
    req(`/tef/pagamentos/${id}/vincular`, {
      method: 'POST',
      body: JSON.stringify({ comandaId }),
    }),
  tefSimular: (id: string, status?: string) =>
    req(`/tef/pagamentos/${id}/simular`, {
      method: 'POST',
      body: JSON.stringify({ status: status ?? 'aprovado' }),
    }),
  // Cardápio digital (Fase J)
  cardapioConfig: () => req('/cardapio/config'),
  setCardapioConfig: (body: Record<string, unknown>) =>
    req('/cardapio/config', { method: 'PUT', body: JSON.stringify(body) }),
  // Os dias especiais do horário da loja (H1, mig 512): Delivery › Configurações › Horários › Dias especiais. (O
  // `diasEspeciais` acima é outro: o feriado da escala.)
  diasEspeciaisDoHorario: (situacao: 'proximos' | 'passados' = 'proximos') =>
    req(`/cardapio/dias-especiais${situacao === 'passados' ? '?situacao=passados' : ''}`),
  criarDiaEspecialDoHorario: (body: Record<string, unknown>) =>
    req('/cardapio/dias-especiais', { method: 'POST', body: JSON.stringify(body) }),
  editarDiaEspecialDoHorario: (id: string, body: Record<string, unknown>) =>
    req(`/cardapio/dias-especiais/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  excluirDiaEspecialDoHorario: (id: string) => req(`/cardapio/dias-especiais/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // Os feriados sem resposta (H2a): 60 dias na lista de Horários, 10 na faixa da tela.
  diasEspeciaisSemResposta: (dias?: number) => req(`/cardapio/dias-especiais/sem-resposta${dias ? `?dias=${dias}` : ''}`),
  agendadosDoPeriodo: (de: string, ate?: string) =>
    req(`/cardapio/dias-especiais/agendados?de=${encodeURIComponent(de)}${ate ? `&ate=${encodeURIComponent(ate)}` : ''}`),
  // Eventos sazonais do cardápio (Natal, Black Friday, Dia de jogo…): quem tem a permissão da
  // loja vê a agenda; só o presidente grava (o servidor recusa os demais).
  cardapioEventos: () => req('/cardapio/eventos'),
  salvarCardapioEventos: (body: Record<string, unknown>) =>
    req('/cardapio/eventos', { method: 'PUT', body: JSON.stringify(body) }),
  // Regras de sinal da encomenda por faixa de quantidade (mig 187).
  regrasSinalEncomenda: () => req('/cardapio/encomenda/regras-sinal'),
  setRegrasSinalEncomenda: (regras: unknown[]) =>
    req('/cardapio/encomenda/regras-sinal', { method: 'PUT', body: JSON.stringify({ regras }) }),
  produtoPermiteNegativo: (id: string, ativo: boolean) =>
    req(`/produtos/${id}/permite-negativo`, { method: 'POST', body: JSON.stringify({ ativo }) }),
  autoPausaCardapio: () => req('/cardapio/auto-pausa'),
  // A empresa usa a mesma embalagem no balcão e no delivery? (chave única; só gerente e presidente mudam)
  fichasEmbalagem: () => req('/fichas/embalagem'),
  setFichasEmbalagem: (mesmaEmbalagem: boolean) =>
    req('/fichas/embalagem', { method: 'POST', body: JSON.stringify({ mesmaEmbalagem }) }),
  setAutoPausaCardapio: (ativo: boolean) =>
    req('/cardapio/auto-pausa', { method: 'POST', body: JSON.stringify({ ativo }) }),
  // Relatórios de venda (Fase K)
  relatorioVendas: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/vendas${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioProdutos: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/produtos${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioAtendentes: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/atendentes${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioOperacoesCaixa: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/operacoes-caixa${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioBalcao: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/balcao${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioDelivery: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/delivery${q ? `?${q}` : ''}`, daRede(todas));
  },
  // Conferência de valores por canal: venda bruta, desconto por quem banca, taxas
  // e faturamento. Lê só as colunas separadas por origem (mig 241).
  relatorioConferencia: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/conferencia-valores${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioRanking: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/ranking-produtos${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioTurnos: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/turnos${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioTurnoDetalhe: (id: string, todas?: boolean) => req(`/relatorios/turnos/${id}`, daRede(todas)),
  relatorioFaturamento: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/faturamento${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioFaturamentoDelivery: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/relatorios/faturamento-delivery${q ? `?${q}` : ''}`, daRede(todas));
  },
  relatorioProducao: (inicio?: string, fim?: string, agrupamento?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    if (agrupamento) p.set('agrupamento', agrupamento);
    const q = p.toString();
    return req(`/relatorios/producao${q ? `?${q}` : ''}`, daRede(todas));
  },
  // `previaEvento` (ex.: "natal") mostra o cardápio como fica naquele evento sazonal — a prévia do painel.
  // `mesa` (mig 609, P-5): o cardápio aberto pelo QR da mesa (loja em modo mesa) mostra o preço do BALCÃO, sem promoção — o
  // que a comanda da mesa cobra. Sem mesa, o preço do cardápio digital.
  cardapioMenu: (token: string, previaEvento?: string | null, mesa?: string | null) => {
    const q = new URLSearchParams();
    if (previaEvento) q.set('evento', previaEvento);
    if (mesa) q.set('mesa', mesa);
    const s = q.toString();
    return pub(`/publico/cardapio/${token}${s ? `?${s}` : ''}`);
  },
  cardapioPedido: (token: string, body: Record<string, unknown>) =>
    pub(`/publico/cardapio/${token}/pedido`, { method: 'POST', body: JSON.stringify(body) }),
  // A rua que o mapa do navegador não achou (C8): a entrega conferida no servidor pela rua e pelo bairro — a conta do pedido.
  cardapioConferirEntrega: (token: string, body: { rua: string; numero?: string; bairro: string }) =>
    pub(`/publico/cardapio/${token}/entrega`, { method: 'POST', body: JSON.stringify(body) }),
  // Pedido agendado (mig 455): as janelas de 15 min do dia (o dia, os dias que dá para escolher e a esgotada marcada).
  cardapioJanelasAgendado: (token: string, dia: string, tipo: string) =>
    pub(`/publico/cardapio/${token}/agendado/janelas?dia=${encodeURIComponent(dia)}&tipo=${encodeURIComponent(tipo)}`),
  // O cliente muda o horário do pedido agendado (G6): a prova de dono é o `ref` do link (ou o token de Sua conta).
  cardapioMudarHorario: (token: string, id: string, agendamento: string, ref?: string, clienteToken?: string) =>
    pub(`/publico/cardapio/${token}/pedido/${id}/horario`, { method: 'POST', body: JSON.stringify({ agendamento, ref, clienteToken }) }),
  // A loja (painel do Delivery): as janelas sem contar o próprio pedido, e mudar o horário.
  agendadoJanelasDaLoja: (dia: string, tipo: string, pedidoId?: string) =>
    req(`/cardapio/agendado/janelas?dia=${encodeURIComponent(dia)}&tipo=${encodeURIComponent(tipo)}${pedidoId ? `&pedidoId=${pedidoId}` : ''}`),
  agendadoMudarHorario: (id: string, agendamento: string) =>
    req(`/cardapio/agendado/${id}/horario`, { method: 'PATCH', body: JSON.stringify({ agendamento }) }),
  // `clienteToken` (Sua conta) prova quem usa: o cupom pessoal e o "só aniversariantes" (Onda 3, mig 357) pedem.
  // `tipo` e `taxa` (PROMO-R1-45): o cupom de frete grátis só vale — e só aparece — quando tira uma taxa de entrega que existe;
  // a taxa vai SEM o cupom e só quando já se conhece (sem ela, o servidor não recusa pelo frete).
  // `frete`: o tipo e a taxa SEM o cupom (PROMO-R1-45/41) — a mesma régua da sugestão; taxa `null` = ainda não se sabe (não vai).
  cardapioCupomValidar: (token: string, codigo: string, subtotal: number, telefone?: string, clienteToken?: string, frete?: { tipo: 'entrega' | 'retirada'; taxa: number | null }) =>
    pub(`/publico/cardapio/${token}/cupom`, {
      method: 'POST',
      body: JSON.stringify({ codigo, subtotal, telefone, clienteToken, tipo: frete?.tipo, ...(frete?.taxa != null ? { taxa: frete.taxa } : {}) }),
    }),
  cardapioCuponsDisponiveis: (token: string, telefone: string, subtotal: number, frete?: { tipo: 'entrega' | 'retirada'; taxa: number | null }) =>
    pub(
      `/publico/cardapio/${token}/cupons-disponiveis?telefone=${encodeURIComponent(telefone)}&subtotal=${subtotal}` +
        (frete ? `&tipo=${frete.tipo}${frete.taxa != null ? `&taxa=${frete.taxa}` : ''}` : ''),
    ),
  // Ações de PII do cliente: identificadas pelo TOKEN do cliente (não por telefone).
  cardapioFidelidadeResgatar: (token: string, resgateId: string, clienteToken?: string) =>
    pub(`/publico/cardapio/${token}/fidelidade/resgatar`, { method: 'POST', body: JSON.stringify({ resgateId, clienteToken }) }),
  cardapioFidelidadePremios: (token: string, clienteToken?: string) =>
    pub(`/publico/cardapio/${token}/fidelidade/premios${clienteToken ? `?ct=${encodeURIComponent(clienteToken)}` : ''}`),
  /** O cardápio para o cliente identificado (F8 do perfil): ids do "seu de sempre", do "você viu" e das categorias. */
  cardapioParaVoce: (token: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/para-voce?ct=${encodeURIComponent(clienteToken)}`),
  cardapioUltimoPedido: (token: string, clienteToken?: string) =>
    pub(`/publico/cardapio/${token}/ultimo-pedido${clienteToken ? `?ct=${encodeURIComponent(clienteToken)}` : ''}`),
  cardapioStatus: (token: string, id: string, ref?: string) =>
    pub(`/publico/cardapio/${token}/pedido/${id}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`),
  // "Cheguei" na retirada (mig 354): o cliente avisa que chegou. Prova de dono: o `ref` do link ou o token de Sua conta.
  cardapioCheguei: (
    token: string,
    id: string,
    body: { ref?: string; clienteToken?: string; onde?: 'balcao' | 'porta' | null; obs?: string },
  ) => pub(`/publico/cardapio/${token}/pedido/${id}/cheguei`, { method: 'POST', body: JSON.stringify(body) }),
  cardapioPagar: (token: string, id: string) =>
    pub(`/publico/cardapio/${token}/pedido/${id}/pagar`, { method: 'POST', body: '{}' }),
  cardapioVerificarPagamento: (token: string, id: string) =>
    pub(`/publico/cardapio/${token}/pedido/${id}/verificar-pagamento`, { method: 'POST', body: '{}' }),
  // Cliente cancela a própria encomenda (estorno do sinal dentro do prazo). mig 188/S3.
  cardapioCancelarEncomenda: (token: string, id: string, clienteToken?: string, ref?: string) =>
    pub(`/publico/cardapio/${token}/pedido/${id}/cancelar`, { method: 'POST', body: JSON.stringify({ clienteToken, ref }) }),
  // Recorrências de encomenda do cliente (listar + pausar/retomar/cancelar). mig 190/S5.
  cardapioRecorrencias: (token: string, ct: string) =>
    pub(`/publico/cardapio/${token}/recorrencias?ct=${encodeURIComponent(ct)}`),
  cardapioAlterarRecorrencia: (token: string, id: string, acao: 'pausar' | 'retomar' | 'cancelar', clienteToken: string) =>
    pub(`/publico/cardapio/${token}/recorrencias/${id}/${acao}`, { method: 'POST', body: JSON.stringify({ clienteToken }) }),
  cardapioPontos: (token: string, clienteToken?: string) =>
    pub(`/publico/cardapio/${token}/pontos${clienteToken ? `?ct=${encodeURIComponent(clienteToken)}` : ''}`),
  cardapioPromos: (token: string) => pub(`/publico/cardapio/${token}/promos`),
  /** As regras do clube para o cliente (o banner "Regras do clube" — B3). */
  cardapioRegrasDoClube: (token: string) => pub(`/publico/cardapio/${token}/clube/regras`),
  cardapioPecaTambem: (token: string, produtos: string[], mesa?: string | null) =>
    pub(
      `/publico/cardapio/${token}/peca-tambem?produtos=${encodeURIComponent(produtos.join(','))}${mesa ? `&mesa=${encodeURIComponent(mesa)}` : ''}`,
    ),
  // Beacon anônimo do funil do cardápio (F4) — best-effort.
  // Os cliques do cardápio (F4 do perfil do cliente, mig 466): em lotes; `keepalive` para o lote de quem está saindo.
  cardapioInteracoes: (token: string, body: Record<string, unknown>) =>
    pub(`/publico/cardapio/${token}/interacoes`, { method: 'POST', keepalive: true, body: JSON.stringify(body) }),
  cardapioEvento: (token: string, sessao: string, tipo: string, meta?: unknown) =>
    pub(`/publico/cardapio/${token}/evento`, {
      method: 'POST',
      body: JSON.stringify({ sessao, tipo, meta }),
    }),
  // Busca do atendente por telefone (autopreenchimento do "Novo pedido").
  // Tenta primeiro a rota do Delivery, que é servida TAMBÉM pelo servidor local (mig 276):
  // o módulo de clientes só existe na nuvem, então, com a internet da loja fora, a busca
  // devolvia 404, o erro era engolido e o atendente redigitava nome e endereço a cada
  // pedido de um cliente conhecido. A rota antiga fica como reserva (instalação que ainda
  // não recebeu a atualização).
  buscarClienteTelefone: async (telefone: string) => {
    const q = encodeURIComponent(telefone);
    try {
      return await req(`/delivery/clientes/buscar?telefone=${q}`);
    } catch {
      return req(`/clientes/buscar?telefone=${q}`);
    }
  },
  // CRM / segmentação (F3) — base do lojista, uso interno.
  crmResumo: () => req('/clientes/crm/resumo'),
  crmClientes: (params: {
    segmento?: string;
    busca?: string;
    canal?: string;
    bairro?: string;
    ordenar?: string;
    direcao?: string;
    limite?: number;
    offset?: number;
  }) =>
    req(
      `/clientes/crm?${new URLSearchParams(
        Object.entries(params)
          .filter(([, v]) => v != null && v !== '')
          .map(([k, v]) => [k, String(v)]),
      ).toString()}`,
    ),
  crmBairros: () => req('/clientes/crm/bairros'),
  // Exportação de dados sensíveis (auditada no servidor). Retorna { filename, mime, base64 }.
  crmExportar: (body: {
    formato: string;
    segmento?: string;
    busca?: string;
    canal?: string;
    bairro?: string;
    ordenar?: string;
    direcao?: string;
    ids?: string[];
  }) => req('/clientes/export', { method: 'POST', body: JSON.stringify(body) }),
  // Import de contatos (.vcf): prévia (multipart, parseia no servidor) + commit (JSON revisado).
  crmImportarVcfPrevia: (file: File) => uploadFile('/clientes/importar-vcf/previa', file) as unknown as Promise<any>,
  // Planilha CSV (ex.: clientes exportados da Anota Aí) — prévia com o segmento de lá.
  crmImportarPlanilhaPrevia: (file: File, segmento?: string) =>
    uploadFile('/clientes/importar-planilha/previa', file, segmento ? { segmento, fonte: 'anotaai' } : { fonte: 'anotaai' }) as unknown as Promise<any>,
  // origem = { fonte, segmento } da planilha (grava a procedência só nos clientes NOVOS).
  crmImportarContatos: (contatos: any[], consentimento: boolean, origem?: { fonte: string; segmento: string | null }) =>
    req('/clientes/importar', { method: 'POST', body: JSON.stringify({ contatos, consentimento, origem }) }),
  crmHistorico: (id: string) => req(`/clientes/crm/${encodeURIComponent(id)}/historico`),
  // Perfil do cliente (F1a/F1b do docs/plano-perfil-cliente.md): presidente e gerente com o módulo ligado (o servidor confere).
  perfilClienteFicha: (id: string) => req(`/perfil-cliente/${encodeURIComponent(id)}`),
  perfilClienteResumo: () => req('/perfil-cliente/resumo'),
  /** Saúde da base (F4): os números da loja, somados e sem pessoa — só o presidente. */
  perfilClienteSaude: () => req('/perfil-cliente/saude'),
  perfilClienteRecalcular: () => req('/perfil-cliente/recalcular', { method: 'POST' }),
  perfilClienteCartaoDoCaso: (casoId: string) => req(`/perfil-cliente/caso/${encodeURIComponent(casoId)}`),
  // Delivery › Clientes › Calendário de eventos (F2 do perfil do cliente, mig 461) — só nuvem, presidente e gerente.
  calendarioDaLoja: (de: string, ate: string) =>
    req(`/calendario-da-loja?de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}`),
  calendarioCriarEvento: (body: Record<string, unknown>) =>
    req('/calendario-da-loja/eventos', { method: 'POST', body: JSON.stringify(body) }),
  calendarioEditarEvento: (id: string, body: Record<string, unknown>) =>
    req(`/calendario-da-loja/eventos/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  calendarioExcluirEvento: (id: string) => req(`/calendario-da-loja/eventos/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // Campanhas de WhatsApp por segmento (F5 + épico marketing) — só nuvem, só gestão.
  // `habitual` (F7 parte 4b): a prévia "na hora habitual de cada cliente" — só o aceite clicado, quem fica de fora e as horas
  // num dia como hoje, dentro da janela de horário da campanha (quando tem).
  crmCampanhaPrevia: (
    segmento: string,
    recuperacaoDias?: number,
    habitual?: { horaInicio?: string | null; horaFim?: string | null } | null,
  ) =>
    req(
      `/campanhas/previa?segmento=${encodeURIComponent(segmento)}` +
        (recuperacaoDias ? `&recuperacaoDias=${recuperacaoDias}` : '') +
        (habitual
          ? '&habitual=1' +
            (habitual.horaInicio ? `&horaInicio=${encodeURIComponent(habitual.horaInicio)}` : '') +
            (habitual.horaFim ? `&horaFim=${encodeURIComponent(habitual.horaFim)}` : '')
          : ''),
    ),
  // O histórico de campanhas EM PÁGINAS (PROMO-R1-55): `{ itens, total, situacoes, proxima }` — a situação filtra no servidor,
  // `apos` = a `proxima` da página anterior ("Carregar mais"), `limite` de 1 a 100 (padrão 20).
  crmCampanhas: (consulta: { situacao?: string | null; apos?: string | null; limite?: number } = {}) => {
    const q = new URLSearchParams();
    if (consulta.situacao) q.set('situacao', consulta.situacao);
    if (consulta.apos) q.set('apos', consulta.apos);
    if (consulta.limite) q.set('limite', String(consulta.limite));
    const s = q.toString();
    return req(`/campanhas${s ? `?${s}` : ''}`);
  },
  // O cupom da campanha conferido ANTES de criar (PROMO-R1-32/54) — a mesma decisão do criar: `{ acao: 'nenhum'|'criar'|'usar'|
  // 'recusar', cupom, recusa }` (a recusa com o status, o código, a mensagem e as diferenças do cupom gravado).
  crmCampanhaCupom: (consulta: { tipo: string; codigo: string; criar: boolean; valor?: string | number | null; duracao?: string | number | null }) => {
    const q = new URLSearchParams({ tipo: consulta.tipo, codigo: consulta.codigo, criar: consulta.criar ? '1' : '0' });
    if (consulta.criar && consulta.valor != null && consulta.valor !== '') q.set('valor', String(consulta.valor));
    if (consulta.criar && consulta.duracao != null && consulta.duracao !== '') q.set('duracao', String(consulta.duracao));
    return req(`/campanhas/cupom?${q.toString()}`);
  },
  // Delivery › Marketing › Automáticas (Onda 3, mig 356): o painel (ajustes, prévia, modelo, resultado), salvar só o que
  // mudou e o "Enviar à Meta" do modelo. Só gerente e presidente (o servidor confere).
  marketingAutomaticas: () => req('/marketing/automaticas'),
  salvarMarketingAutomaticas: (body: Record<string, unknown>) =>
    req('/marketing/automaticas', { method: 'PUT', body: JSON.stringify(body) }),
  enviarModeloAutomatica: (tipo: 'cashback' | 'aniversario' | 'volta' | 'inicio_mes') =>
    req(`/marketing/automaticas/modelo/${encodeURIComponent(tipo)}`, { method: 'POST' }),
  // "Quem voltou" de uma automática (últimos 30 dias): pediu em até 7 dias depois da mensagem.
  marketingQuemVoltou: (tipo: 'cashback' | 'aniversario' | 'volta' | 'inicio_mes') => req(`/marketing/automaticas/voltaram/${encodeURIComponent(tipo)}`),
  // Delivery › Marketing › Clube (mig 471, fase A0): a configuração e o catálogo de prêmios. Presidente e gerente leem;
  // só o presidente muda (o servidor confere). Cada rota que muda devolve o painel inteiro.
  clubePainel: () => req('/marketing/clube'),
  clubeSalvarConfig: (body: Record<string, unknown>) => req('/marketing/clube/config', { method: 'PUT', body: JSON.stringify(body) }),
  /** Os resultados do clube (A4): `periodo` = mes | mes_passado | 90d. */
  clubeResultados: (periodo: string) => req(`/marketing/clube/resultados?periodo=${encodeURIComponent(periodo)}`),
  clubeProdutos: () => req('/marketing/clube/produtos'),
  clubeCriarPremio: (body: Record<string, unknown>) => req('/marketing/clube/premios', { method: 'POST', body: JSON.stringify(body) }),
  clubeEditarPremio: (id: string, body: Record<string, unknown>) =>
    req(`/marketing/clube/premios/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  clubeExcluirPremio: (id: string) => req(`/marketing/clube/premios/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** O gatilho "Pedido entregue" do prêmio surpresa (mig 474): `{ ativo?, premioId? }` — o ausente fica como está. */
  clubeSalvarGatilhoEntregue: (body: { ativo?: boolean; premioId?: string | null }) =>
    req('/marketing/clube/gatilhos/entregue', { method: 'PUT', body: JSON.stringify(body) }),
  /** O gatilho "Depois de uma reclamação" (A1b): `{ ativo?, premios?, limite?, quem? }` — o ausente fica como está. */
  clubeSalvarGatilhoReclamacao: (body: { ativo?: boolean; premios?: string[]; limite?: string; quem?: string }) =>
    req('/marketing/clube/gatilhos/reclamacao', { method: 'PUT', body: JSON.stringify(body) }),
  /** O gatilho "Pela classificação do marketing" (A1c): `{ ativo?, segmentos?, premioId?, periodoDias? }`. */
  clubeSalvarGatilhoClassificacao: (body: { ativo?: boolean; segmentos?: string[]; premioId?: string | null; periodoDias?: number }) =>
    req('/marketing/clube/gatilhos/classificacao', { method: 'PUT', body: JSON.stringify(body) }),
  /** O gatilho "Em disparo (campanha)" (A1d, mig 477): liga a opção do prêmio na criação da campanha. */
  clubeSalvarGatilhoCampanha: (body: { ativo: boolean }) =>
    req('/marketing/clube/gatilhos/campanha', { method: 'PUT', body: JSON.stringify(body) }),
  /** O prêmio de desculpas do caso (A1b): a gaveta (se aparece, se pode, os prêmios) e mandar. */
  atendimentoPremioDesculpas: (id: string) => req(`/atendimento/${encodeURIComponent(id)}/premio-desculpas`),
  atendimentoMandarPremioDesculpas: (id: string, body: { premioId: string; mensagem?: string }) =>
    req(`/atendimento/${encodeURIComponent(id)}/premio-desculpas`, { method: 'POST', body: JSON.stringify(body) }),
  // O aniversário na gaveta do cliente (Delivery › Clientes): ver e corrigir (gerente e presidente, com o motivo).
  crmAniversario: (id: string) => req(`/clientes/crm/${encodeURIComponent(id)}/aniversario`),
  crmCorrigirAniversario: (id: string, body: { dia: number; mes: number; motivo?: string }) =>
    req(`/clientes/crm/${encodeURIComponent(id)}/aniversario`, { method: 'POST', body: JSON.stringify(body) }),
  crmCampanhaMetricas: (id: string) => req(`/campanhas/${encodeURIComponent(id)}/metricas`),
  // Corpo rico (tipo, link, imagem, agendamento, tetos, cupom automático).
  crmCampanhaCriar: (body: any) =>
    req('/campanhas', { method: 'POST', body: JSON.stringify(body) }),
  // Envia a campanha para UM número (teste do gestor) — não cria campanha.
  crmCampanhaTeste: (body: any) =>
    req('/campanhas/teste', { method: 'POST', body: JSON.stringify(body) }),
  crmCampanhaPausar: (id: string, pausar: boolean) =>
    req(`/campanhas/${encodeURIComponent(id)}/pausar`, { method: 'POST', body: JSON.stringify({ pausar }) }),
  crmCampanhaExcluir: (id: string) =>
    req(`/campanhas/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  crmOptOut: (clienteId: string, optOut: boolean) =>
    req('/campanhas/opt-out', { method: 'POST', body: JSON.stringify({ clienteId, optOut }) }),
  crmExcluirTelefone: (telefone: string) =>
    req('/campanhas/excluir-telefone', { method: 'POST', body: JSON.stringify({ telefone }) }),
  // A lista de quem pediu SAIR EM PÁGINAS (PROMO-R1-56): `{ itens, total (o da busca), naLista, proxima }`; `busca` = parte do
  // nome do cliente ou do número.
  crmOptoutLista: (consulta: { busca?: string | null; apos?: string | null; limite?: number } = {}) => {
    const q = new URLSearchParams();
    if (consulta.busca) q.set('busca', consulta.busca);
    if (consulta.apos) q.set('apos', consulta.apos);
    if (consulta.limite) q.set('limite', String(consulta.limite));
    const s = q.toString();
    return req(`/campanhas/optout${s ? `?${s}` : ''}`);
  },
  crmFunil: (dias = 30) => req(`/clientes/funil?dias=${dias}`),
  // E2b — entregadores ao vivo da loja (última posição/15min + pedidos em rota). A rota nova é
  // servida TAMBÉM pelo servidor da loja (que pede à nuvem); a antiga fica de reserva para
  // nuvem que ainda não recebeu a atualização.
  entregadoresAoVivo: async () => {
    try {
      return await req('/delivery/entregadores-ao-vivo');
    } catch {
      return req('/entregador/ao-vivo');
    }
  },
  // Mapa dos entregadores no KDS (mig 293): `habilitado:false` = a loja não ligou a chave.
  entregadoresAoVivoKds: () => req('/delivery/entregadores-ao-vivo/kds'),
  // "Mostrar num KDS" do Mapa ao vivo (entrega 5, mig 338): as telas de KDS da loja e as que mostram o mapa; gravar
  // manda a lista inteira dos marcados (vazia = tirar de todos).
  telasKdsDoMapa: () => req('/delivery/entregadores-ao-vivo/telas-kds'),
  mostrarMapaNosKds: (kdsIds: string[]) =>
    req('/delivery/entregadores-ao-vivo/telas-kds', { method: 'PUT', body: JSON.stringify({ kdsIds }) }),
  // E5 — pagamento do entregador.
  entregadorPagamentoConfig: () => req('/entregador/pagamento/config'),
  entregadorPagamentoConfigSalvar: (body: {
    modelo: string;
    diariaCentavos: number;
    taxaEntregaCentavos: number;
    taxaFixaCentavos: number;
    raioChegadaM: number;
    baseTaxa?: string; // real | fixa
    periodicidade?: string; // dia | semana | quinzena
    maxPedidosEntregador?: number; // lote da saída multi-parada
    avisoPortariaMin?: number; // o aviso da portaria (mig 527): 0 = desligado, 2, 3 ou 5 minutos antes
  }) => req('/entregador/pagamento/config', { method: 'POST', body: JSON.stringify(body) }),
  // Fechamento por PERÍODO (dia/semana/quinzena conforme a config de cada entregador).
  entregadorFechamento: () => req('/entregador/pagamento/fechamento'),
  // Finaliza e PAGA o entregador (gera a sangria no caixa de entregas).
  entregadorFechar: (body: { colaboradorId: string }) =>
    req('/entregador/pagamento/fechar', { method: 'POST', body: JSON.stringify(body) }),
  // Perfil de pagamento POR entregador (sobrepõe o padrão da loja).
  entregadorPerfisPagamento: () => req('/entregador/pagamento/perfis'),
  entregadorPerfilSalvar: (body: {
    colaboradorId: string;
    usarPadrao?: boolean;
    modelo?: string;
    diariaCentavos?: number;
    taxaEntregaCentavos?: number;
    taxaFixaCentavos?: number;
    baseTaxa?: string;
    periodicidade?: string;
  }) => req('/entregador/pagamento/perfil', { method: 'POST', body: JSON.stringify(body) }),
  // Número de marketing (F5b) — 2º WhatsApp p/ campanhas.
  whatsappMarketingStatus: () => req('/whatsapp/marketing/status'),
  whatsappMarketingConectar: () => req('/whatsapp/marketing/conectar', { method: 'POST' }),
  whatsappMarketingDesconectar: () => req('/whatsapp/marketing/desconectar', { method: 'DELETE' }),
  // Cliente do cardápio (link mágico assinado).
  clienteIdentificar: (token: string, body: Record<string, unknown>) =>
    pub(`/publico/cardapio/${token}/cliente/identificar`, { method: 'POST', body: JSON.stringify(body) }),
  cardapioResolverLink: (token: string, slug: string) =>
    pub(`/publico/cardapio/${token}/cliente/link/${encodeURIComponent(slug)}`),
  clienteOtpEnviar: (token: string, telefone: string) =>
    pub(`/publico/cardapio/${token}/cliente/otp/enviar`, { method: 'POST', body: JSON.stringify({ telefone }) }),
  clienteOtpConfirmar: (token: string, body: Record<string, unknown>) =>
    pub(`/publico/cardapio/${token}/cliente/otp/confirmar`, { method: 'POST', body: JSON.stringify(body) }),
  clientePerfil: (token: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente?clienteToken=${encodeURIComponent(clienteToken)}`),
  clienteNotificacoes: (token: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/notificacoes?clienteToken=${encodeURIComponent(clienteToken)}`),
  clienteNotificacoesLidas: (token: string, clienteToken: string, ids?: string[]) =>
    pub(`/publico/cardapio/${token}/cliente/notificacoes/lidas`, { method: 'POST', body: JSON.stringify({ clienteToken, ids }) }),
  clienteAddEndereco: (token: string, body: Record<string, unknown>) =>
    pub(`/publico/cardapio/${token}/cliente/endereco`, { method: 'POST', body: JSON.stringify(body) }),
  clienteRemEndereco: (token: string, id: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/endereco/${id}?clienteToken=${encodeURIComponent(clienteToken)}`, { method: 'DELETE' }),
  clientePrincipalEndereco: (token: string, id: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/endereco/${id}/principal`, { method: 'POST', body: JSON.stringify({ clienteToken }) }),
  // A chave "Promoções pelo WhatsApp" do Perfil (desligar = sair das campanhas da loja).
  clientePromocoes: (token: string, clienteToken: string, ativo: boolean) =>
    pub(`/publico/cardapio/${token}/cliente/promocoes`, { method: 'POST', body: JSON.stringify({ clienteToken, ativo }) }),
  // Privacidade e o que o cliente conta (F1c do plano do perfil do cliente): prova de posse pelo clienteToken.
  clientePrivacidade: (token: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/privacidade?clienteToken=${encodeURIComponent(clienteToken)}`),
  clienteDefinirPrivacidade: (token: string, body: any) =>
    pub(`/publico/cardapio/${token}/cliente/privacidade`, { method: 'POST', body: JSON.stringify(body) }),
  // O aniversário (Onda 3, mig 357): o cliente informa (Perfil ou a pergunta da confirmação) e corrige uma vez.
  clienteAniversario: (token: string, clienteToken: string, dia: number, mes: number, origem: 'perfil' | 'confirmacao') =>
    pub(`/publico/cardapio/${token}/cliente/aniversario`, { method: 'POST', body: JSON.stringify({ clienteToken, dia, mes, origem }) }),
  clienteAniversarioAgoraNao: (token: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/aniversario/agora-nao`, { method: 'POST', body: JSON.stringify({ clienteToken }) }),
  // Os presentes (cupons pessoais das automáticas) — Sua conta › Benefícios.
  clientePresentes: (token: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/presentes?clienteToken=${encodeURIComponent(clienteToken)}`),
  /** O álbum de selos completo (A2): o cliente escolhe o prêmio — vira cupom na hora. */
  clienteEscolherDoAlbum: (token: string, clienteToken: string, premioId: string) =>
    pub(`/publico/cardapio/${token}/cliente/clube/album`, { method: 'POST', body: JSON.stringify({ clienteToken, premioId }) }),
  /** A meta do mês (A3): o cliente escolhe o prêmio de um nível que bateu — vira cupom na hora. */
  clienteEscolherDaMeta: (token: string, clienteToken: string, mes: string, nivel: number, premioId: string) =>
    pub(`/publico/cardapio/${token}/cliente/clube/meta`, { method: 'POST', body: JSON.stringify({ clienteToken, mes, nivel, premioId }) }),
  clienteEsquecer: (token: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/esquecer`, { method: 'POST', body: JSON.stringify({ clienteToken }) }),
  clientePedirDeNovo: (token: string, pedidoId: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/pedir-de-novo/${pedidoId}`, { method: 'POST', body: JSON.stringify({ clienteToken }) }),
  clienteSolicitarCancelamento: (token: string, pedidoId: string, clienteToken: string) =>
    pub(`/publico/cardapio/${token}/cliente/pedido/${pedidoId}/solicitar-cancelamento`, { method: 'POST', body: JSON.stringify({ clienteToken }) }),
  clienteSolicitarAlteracao: (token: string, pedidoId: string, clienteToken: string, alvo: string, detalhe?: string) =>
    pub(`/publico/cardapio/${token}/cliente/pedido/${pedidoId}/solicitar-alteracao`, { method: 'POST', body: JSON.stringify({ clienteToken, alvo, detalhe }) }),
  cardapioBairros: () => req('/cardapio/bairros'),
  setCardapioBairros: (bairros: unknown[]) =>
    req('/cardapio/bairros', { method: 'PUT', body: JSON.stringify({ bairros }) }),
  // Área de entrega DESENHADA no mapa (mig 425): a lista inteira, na ordem (a de cima vence onde se cruzam).
  areasEntrega: () => req('/cardapio/areas-entrega'),
  setAreasEntrega: (areas: unknown[]) => req('/cardapio/areas-entrega', { method: 'PUT', body: JSON.stringify({ areas }) }),
  cardapioBanners: () => req('/cardapio/banners'),
  // `lidos`: os ids da lista que a tela leu (PROMO-R1-20/21) — se outra pessoa salvou no meio, o servidor responde 409.
  setCardapioBanners: (banners: unknown[], lidos: string[]) =>
    req('/cardapio/banners', { method: 'PUT', body: JSON.stringify({ banners, lidos }) }),
  // "Criar com IA" dos banners (B2, mig 485): criar gasta a franquia de imagem; a `chave` repete o pedido sem pagar de novo.
  bannerIaSituacao: () => req('/cardapio/banners/ia/situacao') as Promise<any>,
  bannerIaMelhorar: (pedido: string) =>
    req('/cardapio/banners/ia/melhorar', { method: 'POST', body: JSON.stringify({ pedido }) }) as Promise<{ pedido: string }>,
  // O GIF da imagem já guardada (mig 487): sem IA e sem franquia.
  bannerIaAnimar: (imagemRef: string) =>
    req('/cardapio/banners/ia/animar', { method: 'POST', body: JSON.stringify({ imagemRef }) }) as Promise<
      { ok: true; imagemAnimadaRef: string } | { ok: false; motivo: string; mensagem: string }
    >,
  bannerIaCriar: (campos: Record<string, string>, foto: File | null) =>
    uploadFile('/cardapio/banners/ia/criar', foto, campos) as unknown as Promise<
      | { ok: true; imagemRef: string; franquia: { usados: number; total: number } | null }
      | { ok: false; motivo: string; mensagem: string }
    >,
  cardapioCupons: () => req('/cardapio/cupons'),
  criarCupom: (body: Record<string, unknown>) =>
    req('/cardapio/cupons', { method: 'POST', body: JSON.stringify(body) }),
  removerCupom: (id: string) => req(`/cardapio/cupons/${id}`, { method: 'DELETE' }),
  // Fidelidade (gestão)
  fidelidadePlanos: () => req('/fidelidade/planos'),
  salvarFidelidadePlano: (body: Record<string, unknown>) =>
    req('/fidelidade/planos', { method: 'POST', body: JSON.stringify(body) }),
  removerFidelidadePlano: (id: string) => req(`/fidelidade/planos/${id}`, { method: 'DELETE' }),
  finalizarFidelidadePlano: (id: string) =>
    req(`/fidelidade/planos/${id}/finalizar`, { method: 'POST', body: '{}' }),
  fidelidadeParticipantes: (id: string, telefone = '') =>
    req(`/fidelidade/planos/${id}/participantes?telefone=${encodeURIComponent(telefone)}`),
  ajustarFidelidadePontos: (id: string, body: Record<string, unknown>) =>
    req(`/fidelidade/planos/${id}/pontos`, { method: 'PUT', body: JSON.stringify(body) }),
  fidelidadeRelatorio: (periodo = 'dia') =>
    req(`/fidelidade/relatorio?periodo=${encodeURIComponent(periodo)}`),
  // O período pode levar a hora da faixa ("2026-12-05 18:00:00", D2 da auditoria de Relatórios): vai codificado.
  fidelidadeRelatorioPeriodo: (inicio = '', fim = '', telefone = '') =>
    req(`/fidelidade/relatorio/periodo?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}&telefone=${encodeURIComponent(telefone)}`),
  // Cashback (gestão)
  cashbackPlanos: () => req('/cashback/planos'),
  salvarCashbackPlano: (body: Record<string, unknown>) =>
    req('/cashback/planos', { method: 'POST', body: JSON.stringify(body) }),
  removerCashbackPlano: (id: string) => req(`/cashback/planos/${id}`, { method: 'DELETE' }),
  finalizarCashbackPlano: (id: string) =>
    req(`/cashback/planos/${id}/finalizar`, { method: 'POST', body: '{}' }),
  cashbackRelatorio: (inicio = '', fim = '', telefone = '') =>
    req(`/cashback/relatorio?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}&telefone=${encodeURIComponent(telefone)}`),
  // Cashback (público, cardápio) — identificado pelo TOKEN do cliente.
  cardapioCashback: (token: string, clienteToken?: string) =>
    pub(`/publico/cardapio/${token}/cashback${clienteToken ? `?ct=${encodeURIComponent(clienteToken)}` : ''}`),
  // `chave`: a intenção do toque (PROMO-R1-29) — o reenvio da mesma devolve o vale da 1ª vez, sem gastar os pontos de novo.
  cardapioCashbackResgatar: (token: string, clienteToken: string | undefined, produtoId: string, chave?: string) =>
    pub(`/publico/cardapio/${token}/cashback/resgatar`, { method: 'POST', body: JSON.stringify({ clienteToken, produtoId, chave }) }),
  comandas: () => req('/vendas/comandas'),
  comanda: (id: string) => req(`/vendas/comandas/${id}`),
  abrirComanda: (body: Record<string, unknown>) =>
    req('/vendas/comandas', { method: 'POST', body: JSON.stringify(body) }),
  addComandaItem: (id: string, body: Record<string, unknown>) =>
    req(`/vendas/comandas/${id}/itens`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  // O que a regra do lugar não deixa cobrar, para avisar na hora de lançar (regras do salão, ST2): nos dois lados, só lê. Ver `lib/aviso-da-conta.ts`.
  avisoDaConta: () => req('/aviso-da-conta'),
  removerComandaItem: (itemId: string, justificativa: string) =>
    req(`/vendas/comandas/itens/${itemId}`, { method: 'DELETE', body: JSON.stringify({ justificativa }) }),
  excluirMesa: (id: string) => req(`/vendas/mesas/${id}`, { method: 'DELETE' }),
  // `pagina` (REL-R1-19): a busca, a situação, quem retirou e o cursor vão ao servidor, que devolve a página com o total e as
  // contagens (`lib/retiradas.ts`). Sem ela, a lista de sempre (as 300 mais recentes) — a do Mister e a do servidor antigo.
  remocoesItens: (inicio?: string, fim?: string, todas?: boolean, pagina?: Record<string, string>) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    for (const [k, v] of Object.entries(pagina ?? {})) p.set(k, v);
    const q = p.toString();
    return req(`/vendas/remocoes${q ? `?${q}` : ''}`, daRede(todas));
  },
  fecharComanda: (id: string, body: Record<string, unknown>) =>
    req(`/vendas/comandas/${id}/fechar`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  janelasPico: (unidadeId?: string) =>
    req(`/janelas-pico${unidadeId ? `?unidadeId=${unidadeId}` : ''}`),
  fornecedores: () => req('/fornecedores'),
  fornecedorPendencias: () => req('/fornecedores/pendencias'),
  marcarPonto: (body: Record<string, unknown>) =>
    req('/ponto/marcar', { method: 'POST', body: JSON.stringify(body) }),
  pontoDia: (data?: string, colaboradorId?: string) => {
    const p = new URLSearchParams();
    if (data) p.set('data', data);
    if (colaboradorId) p.set('colaboradorId', colaboradorId);
    const q = p.toString();
    return req(`/ponto/dia${q ? `?${q}` : ''}`);
  },
  pontoEspelho: (colaboradorId: string, inicio: string, fim: string) =>
    req(
      `/ponto/espelho?colaboradorId=${colaboradorId}&inicio=${inicio}&fim=${fim}`,
    ),
  pontoPessoas: (data?: string) =>
    req(`/ponto/pessoas${data ? `?data=${data}` : ''}`),
  incluirMarcacaoPonto: (body: Record<string, unknown>) =>
    req('/ponto/marcacao-manual', { method: 'POST', body: JSON.stringify(body) }),
  criarAjustePonto: (body: Record<string, unknown>) =>
    req('/ponto/ajuste', { method: 'POST', body: JSON.stringify(body) }),
  // Fechamento mensal de ponto / espelho (Épico #2)
  pontoFechamentos: () => req('/ponto/fechamentos'),
  gerarFechamentoPonto: (competencia?: string) =>
    req('/ponto/fechamentos/gerar', {
      method: 'POST',
      body: JSON.stringify(competencia ? { competencia } : {}),
    }),
  // M3a parte 4b: o PDF do boleto lançado pelo Mister (com auth), como object URL para abrir (o mesmo do "Ver o PDF").
  misterDocumentoPdfUrl: async (id: string): Promise<string> => {
    const token = getJwt();
    const res = await fetch(`${apiBase()}/mister/documentos/${encodeURIComponent(id)}/pdf`, {
      credentials: ehEdge() ? 'same-origin' : 'include',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) throw new Error(res.status === 404 ? 'O PDF é do boleto lançado: este documento não foi lançado.' : `Erro ${res.status} ao gerar o PDF`);
    return URL.createObjectURL(await res.blob());
  },
  // AG2: o gráfico ou o PDF de uma resposta do Mister na conversa da tela (com auth), como object URL. Quem pediu solta a URL.
  misterArquivoDaConversaUrl: async (id: string): Promise<string> => {
    const token = getJwt();
    const res = await fetch(`${apiBase()}/mister/conversar/arquivo/${encodeURIComponent(id)}`, {
      credentials: ehEdge() ? 'same-origin' : 'include',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) throw new Error(res.status === 404 ? 'Este arquivo não está mais aqui. Peça de novo ao Mister.' : 'Não consegui abrir o arquivo agora.');
    return URL.createObjectURL(await res.blob());
  },
  // M3c.4: o PDF do relatório por insumo do Mister (com auth), pelos mesmos parâmetros da página, como object URL.
  misterRelatorioPdfUrl: async (parametros: string): Promise<string> => {
    const token = getJwt();
    const res = await fetch(`${apiBase()}/mister/relatorio/insumo/pdf?${parametros}`, {
      credentials: ehEdge() ? 'same-origin' : 'include',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { message?: unknown };
      throw new Error(typeof j?.message === 'string' ? j.message : `Erro ${res.status} ao gerar o PDF`);
    }
    return URL.createObjectURL(await res.blob());
  },
  // Baixa o PDF consolidado do espelho (com auth) e devolve um object URL p/ abrir.
  pontoEspelhoPdfUrl: async (competencia: string): Promise<string> => {
    const token = getJwt();
    const res = await fetch(
      `${apiBase()}/ponto/fechamentos/${competencia}/pdf`,
      {
        credentials: ehEdge() ? 'same-origin' : 'include',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(getUnidadeAtual()
            ? { 'X-Unidade-Id': getUnidadeAtual() as string }
            : {}),
        },
      },
    );
    if (!res.ok) throw new Error(`Erro ${res.status} ao gerar o PDF`);
    return URL.createObjectURL(await res.blob());
  },
  enviarEspelhoPonto: (
    competencia: string,
    resp?: { nome?: string; telefone?: string; contadorId?: string },
  ) =>
    req(`/ponto/fechamentos/${competencia}/enviar`, {
      method: 'POST',
      body: JSON.stringify(resp ?? {}),
    }),
  // Em páginas (FIN-R3-13): `limite` contas depois da `posicao` da última (`apos`).
  financeiroTitulos: (tipo?: string, status?: string, pagina?: { limite?: number; apos?: string | null }) => {
    const p = new URLSearchParams();
    if (tipo) p.set('tipo', tipo);
    if (status) p.set('status', status);
    if (pagina?.limite) p.set('limite', String(pagina.limite));
    if (pagina?.apos) p.set('apos', pagina.apos);
    const q = p.toString();
    return req(`/financeiro/titulos${q ? `?${q}` : ''}`);
  },
  financeiroResumo: () => req('/financeiro/resumo'),
  financeiroFluxo: (dias?: number) =>
    req(`/financeiro/fluxo${dias ? `?dias=${dias}` : ''}`),
  caixaAberta: (origem?: string) =>
    req(`/financeiro/caixa${origem ? `?origem=${origem}` : ''}`),
  formasPagamento: () => req('/financeiro/formas-pagamento'),
  // Empresa do token (própria) + config do presidente (janela de espelho do edge).
  empresaMinha: () => req('/empresas'),
  atualizarConfigEmpresa: (body: { mirrorDias?: number; snapshotHora?: string }) =>
    req('/empresas/config', { method: 'PATCH', body: JSON.stringify(body) }),
  // O que foi direto para a conta do dono (Pix transferido): só o presidente, só na nuvem.
  pixTransferido: () => req('/financeiro/pix-transferido') as Promise<ListaDoPix>,
  responderPixTransferido: (id: string, body: { resposta: RespostaDoPix; versao: number }) =>
    req(`/financeiro/pix-transferido/${id}/resposta`, { method: 'POST', body: JSON.stringify(body) }) as Promise<PixRecebido>,
  criarFormaPagamento: (body: Record<string, unknown>) =>
    req('/financeiro/formas-pagamento', { method: 'POST', body: JSON.stringify(body) }),
  atualizarFormaPagamento: (id: string, body: Record<string, unknown>) =>
    req(`/financeiro/formas-pagamento/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removerFormaPagamento: (id: string) =>
    req(`/financeiro/formas-pagamento/${id}`, { method: 'DELETE' }),
  ativarFormaPagamento: (id: string, ativo: boolean) =>
    req(`/financeiro/formas-pagamento/${id}/ativa`, { method: 'POST', body: JSON.stringify({ ativo }) }),
  caixaConfig: () => req('/financeiro/caixa/config'),
  setCaixaLivre: (ativo: boolean) =>
    req('/financeiro/caixa/config/livre', {
      method: 'POST',
      body: JSON.stringify({ ativo }),
    }),
  // `visto` (IMP-R3-01, rodada 3): o erro que a tela mostrava (as tentativas) — mudou (outro operador retomou) → 409.
  // `versao` (IMP-R3-01, rodada 4): a versão do trabalho que o diálogo mostrava — muda a cada gravação, mesmo com as tentativas iguais.
  reimprimir: (id: string, equipamentoId?: string | null, visto?: { tentativas?: number; versao?: string }) =>
    req(`/impressao/${id}/reimprimir`, { method: 'POST', body: JSON.stringify({ equipamentoId: equipamentoId ?? null, ...(visto ?? {}) }) }),
  // `comTotais` (IMP-R4-12, rodada 4): { itens, totais } — o que pede ação vem inteiro e os totais são os reais; sem ele, a lista.
  impressaoFila: (comTotais?: boolean) => req(comTotais ? '/impressao/fila?totais=1' : '/impressao/fila'),
  // Estado de cada impressora (última impressão certa / falha / sem responder) — mig 269.
  impressorasEstado: () => req('/impressao/impressoras/estado'),
  // Produtos cujo setor não existe nesta loja (a via cai na impressora padrão).
  avisosRoteamento: () => req('/impressao/avisos-roteamento'),
  impressoraTeste: (id: string) =>
    req(`/impressao/impressoras/${id}/teste`, { method: 'POST', body: '{}' }),
  abrirCaixa: (body: Record<string, unknown>) =>
    req('/financeiro/caixa/abrir', { method: 'POST', body: JSON.stringify(body) }),
  // O último turno fechado deste caixa, para o diálogo de abrir avisar das formas que ficaram sem contar (sem valores).
  caixaAnterior: (origem: string) =>
    req(`/financeiro/caixa/anterior?origem=${encodeURIComponent(origem)}`) as Promise<{
      id: string;
      turnoNumero: number | null;
      fechadaEm: string | null;
      naoConferidas: { chave: string; rotulo: string }[];
    } | null>,
  movimentarCaixa: (body: Record<string, unknown>) =>
    req('/financeiro/caixa/movimentar', { method: 'POST', body: JSON.stringify(body) }),
  // Financeiro › Sangrias e gastos (mig 640): o que saiu do caixa e a lista de tipos. Só na nuvem; cada mudança num tipo devolve a lista inteira.
  sangrias: (inicio: string, fim: string, todas?: boolean) =>
    req(`/financeiro/sangrias?${new URLSearchParams({ inicio, fim })}`, daRede(todas)) as Promise<SangriasDoPeriodo>,
  dizerTipoDaSangria: (id: string, body: { tipoId: string; versao: number }, todas?: boolean) =>
    req(`/financeiro/sangrias/${id}/tipo`, { method: 'POST', body: JSON.stringify(body), ...daRede(todas) }) as Promise<Sangria>,
  tiposDeSangria: () => req('/financeiro/sangrias/tipos') as Promise<ListaDeTipos>,
  comecarTiposDeSangria: () => req('/financeiro/sangrias/tipos/sugeridos', { method: 'POST' }) as Promise<ListaDeTipos>,
  criarTipoDeSangria: (body: CamposDoTipo) =>
    req('/financeiro/sangrias/tipos', { method: 'POST', body: JSON.stringify(body) }) as Promise<ListaDeTipos>,
  mudarTipoDeSangria: (id: string, body: Partial<CamposDoTipo> & { ativo?: boolean; versao: number }) =>
    req(`/financeiro/sangrias/tipos/${id}`, { method: 'PATCH', body: JSON.stringify(body) }) as Promise<ListaDeTipos>,
  // Pedidos do turno ainda sem baixa (entregas no delivery, retiradas no balcão) e a baixa
  // administrativa das antigas (só gerente/presidente).
  caixaPendencias: (origem: string) => req(`/financeiro/caixa/pendencias?origem=${encodeURIComponent(origem)}`),
  baixarPendenciasAntigas: (origem: string) =>
    req('/financeiro/caixa/pendencias/baixar-antigas', { method: 'POST', body: JSON.stringify({ origem }) }),
  fecharCaixa: (body: Record<string, unknown>) =>
    req('/financeiro/caixa/fechar', { method: 'POST', body: JSON.stringify(body) }),
  fechamentosCaixa: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/financeiro/caixa/fechamentos${q ? `?${q}` : ''}`, daRede(todas));
  },
  /** As vendas de um turno, uma a uma (só o presidente; o servidor recusa os outros). */
  vendasDoTurno: (id: string) => req(`/financeiro/caixa/${encodeURIComponent(id)}/vendas`),
  /** As sangrias e os suprimentos de um turno, com o motivo e quem deu a permissão. */
  movimentosDoTurno: (id: string) => req(`/financeiro/caixa/${encodeURIComponent(id)}/movimentos`),
  // P3: recomputa o esperado do ledger imutável e compara com o gravado (verificador).
  reconciliarCaixa: (id: string) =>
    req(`/financeiro/caixa/${id}/reconciliar`, { method: 'POST', body: '{}' }),
  financeiroDre: (inicio?: string, fim?: string) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/financeiro/dre${q ? `?${q}` : ''}`);
  },
  criarTitulo: (body: Record<string, unknown>) =>
    req('/financeiro/titulos', { method: 'POST', body: JSON.stringify(body) }),
  atualizarTitulo: (id: string, body: Record<string, unknown>) =>
    req(`/financeiro/titulos/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  excluirTitulo: (id: string) =>
    req(`/financeiro/titulos/${id}`, { method: 'DELETE' }),
  pagarTitulo: (id: string, body: Record<string, unknown>) =>
    req(`/financeiro/titulos/${id}/pagar`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  estornarTitulo: (id: string, body: Record<string, unknown> = {}) =>
    req(`/financeiro/titulos/${id}/estornar`, { method: 'POST', body: JSON.stringify(body) }),
  estoqueInteligencia: (inicio?: string, fim?: string, todas?: boolean) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/estoque/inteligencia${q ? `?${q}` : ''}`, daRede(todas));
  },
  estoqueValidades: () => req('/estoque/validades'),
  estoqueCmv: (inicio?: string, fim?: string) => {
    const p = new URLSearchParams();
    if (inicio) p.set('inicio', inicio);
    if (fim) p.set('fim', fim);
    const q = p.toString();
    return req(`/estoque/cmv${q ? `?${q}` : ''}`);
  },
  gerarSnapshotEstoque: () =>
    req('/estoque/snapshot', { method: 'POST', body: '{}' }),
  estoqueAlertas: () => req('/estoque/alertas'),
  resolverAlertaEstoque: (id: string) =>
    req(`/estoque/alertas/${id}/resolver`, { method: 'POST', body: '{}' }),
  muralFeed: () => req('/mural'),
  publicarComunicado: (body: Record<string, unknown>) =>
    req('/mural', { method: 'POST', body: JSON.stringify(body) }),
  muralModelos: () => req('/mural/modelos'),
  confirmarLeituraMural: (id: string) =>
    req(`/mural/${id}/leitura`, { method: 'POST', body: '{}' }),
  fixarComunicado: (id: string) =>
    req(`/mural/${id}/fixar`, { method: 'PATCH', body: '{}' }),
  excluirComunicado: (id: string) =>
    req(`/mural/${id}`, { method: 'DELETE' }),
  climaAtual: () => req('/mural/clima'),
  criarPesquisaClima: (body: Record<string, unknown>) =>
    req('/mural/clima', { method: 'POST', body: JSON.stringify(body) }),
  responderClima: (id: string, body: Record<string, unknown>) =>
    req(`/mural/clima/${id}/responder`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  encerrarClima: (id: string) =>
    req(`/mural/clima/${id}/encerrar`, { method: 'POST', body: '{}' }),
  botRegras: () => req('/bot/regras'),
  botMetricas: () => req('/bot/metricas'),
  criarBotRegra: (body: Record<string, unknown>) =>
    req('/bot/regras', { method: 'POST', body: JSON.stringify(body) }),
  atualizarBotRegra: (id: string, body: Record<string, unknown>) =>
    req(`/bot/regras/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removerBotRegra: (id: string) =>
    req(`/bot/regras/${id}`, { method: 'DELETE' }),
  botPerguntar: (pergunta: string) =>
    req('/bot/perguntar', { method: 'POST', body: JSON.stringify({ pergunta }) }),
  onboardingRamosDetalhes: () => req('/onboarding/ramos-detalhes'),
  onboardingBlueprint: (ramo: string) =>
    req(`/onboarding/blueprint?ramo=${encodeURIComponent(ramo)}`),
  aplicarWizard: (body: Record<string, unknown>) =>
    req('/onboarding/wizard', { method: 'POST', body: JSON.stringify(body) }),
  getPrefs: () => req('/colaborador/me/prefs'),
  patchPrefs: (body: Record<string, unknown>) =>
    req('/colaborador/me/prefs', { method: 'PATCH', body: JSON.stringify(body) }),
  impressoras: () => req('/equipamento/impressoras'),
  salvarImpressora: (body: Record<string, unknown>) =>
    req('/equipamento/impressoras', { method: 'PUT', body: JSON.stringify(body) }),
  // Papel múltiplo (mig 167): liga/desliga cupom/produção sem clobber.
  setPapeisImpressora: (id: string, body: { fazCupom?: boolean; fazProducao?: boolean }) =>
    req(`/equipamento/${id}/papeis`, { method: 'PATCH', body: JSON.stringify(body) }),
  removerImpressora: (id: string) =>
    req(`/equipamento/impressoras/${id}`, { method: 'DELETE' }),
  equipamentos: () => req('/equipamento'),
  // Quem mexeu no cadastro de equipamentos (auditoria da entidade).
  equipamentosHistorico: () => req('/equipamento/historico'),
  // F10 — loja tem edge ativo? (config de impressão fica somente-leitura na nuvem)
  edgeAtivo: () => req('/equipamento/edge-ativo'),
  criarEquipamento: (body: Record<string, unknown>) =>
    req('/equipamento', { method: 'POST', body: JSON.stringify(body) }),
  // F9 — acesso de suporte (presidente vê/revoga)
  suporteEstado: () => req('/suporte/estado'),
  suporteSessoes: () => req('/suporte/sessoes'),
  suporteBloquear: (bloquear: boolean) =>
    req('/suporte/bloquear', { method: 'PATCH', body: JSON.stringify({ bloquear }) }),
  // F9 (D) — presidente concede/retira acesso TOTAL ao suporte (senão só config).
  suporteAcessoTotal: (total: boolean) =>
    req('/suporte/acesso-total', { method: 'PATCH', body: JSON.stringify({ total }) }),
  parearTerminal: (token: string) =>
    req('/equipamento/parear', { method: 'POST', body: JSON.stringify({ token }) }),
  // Módulos ativos para MIM (plano contratado ∩ liga/desliga do presidente).
  // O menu usa isto para não oferecer o que a loja não tem.
  modulosMeus: () => req('/modulos/meus'),
  // Relatórios › Notícias do ramo (mig 494): a cópia do boletim do Pulso; no servidor da loja, pedida à nuvem.
  noticiasDoRamo: (dia?: string) => req(`/noticias-do-ramo${dia ? `?dia=${encodeURIComponent(dia)}` : ''}`),
  // Acerto de contas do sub-PDV de salão (mig 143): a fila do caixa responsável.
  acertos: () => req('/vendas/acertos'),
  baixarAcerto: (id: string, body?: { recebidoCentavos?: number; observacao?: string }) =>
    req(`/vendas/acertos/${id}/baixar`, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  // Pareamento por código (mig 142): o gestor gera, o PC troca por um segredo.
  gerarCodigoTerminal: (id: string) =>
    req(`/equipamento/${id}/codigo`, { method: 'POST' }),
  // "Trocar máquina" (DR): reseta o binding e gera um código novo p/ a máquina nova.
  trocarMaquinaTerminal: (id: string) =>
    req(`/equipamento/${id}/trocar-maquina`, { method: 'POST' }),
  // A tela do caixa (e do garçom, que pareia por ela) diz o tipo: o código de uma estação ou de uma TV digitado aqui é
  // recusado SEM ser gasto (parear sem reinstalar, 22/10/2026).
  parearPorCodigo: (codigo: string) =>
    req('/publico/terminal/parear', { method: 'POST', body: JSON.stringify({ codigo, tipo: 'pdv' }) }),
  // Tela de senhas (mig 337): a TV troca o código pelo segredo SEM login (`pub`) e diz que é uma tela de senhas — o
  // código de outro equipamento é recusado sem ser gasto.
  parearTelaSenhas: (codigo: string) =>
    pub('/publico/terminal/parear', { method: 'POST', body: JSON.stringify({ codigo, tipo: 'tela_senhas' }) }),
  // O quadro da TV (só números), com o id e o segredo do pareamento; nada de sessão, cookie ou redirecionar no 401.
  quadroDaTelaSenhas: (id: string, segredo: string, pagina?: number) =>
    pub(`/publico/senhas${pagina ? `?pagina=${pagina}` : ''}`, {
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'X-Tela-Id': id, 'X-Tela-Segredo': segredo },
    }),
  // Os ajustes de uma TV, na gaveta de Configurações › Equipamentos (tamanhos desta TV; tempo e aviso de todas).
  ajustesDaTelaSenhas: (id: string) => req(`/tela-senhas/${id}/ajustes`),
  salvarAjustesDaTelaSenhas: (id: string, body: { tamanhos?: Record<string, number>; prontoMin?: number; som?: boolean }) =>
    req(`/tela-senhas/${id}/ajustes`, { method: 'PUT', body: JSON.stringify(body) }),
  setTerminalImpressora: (id: string, impressoraId: string | null) =>
    req(`/equipamento/${id}/impressora`, {
      method: 'PATCH',
      body: JSON.stringify({ impressoraId }),
    }),
  revogarEquipamento: (id: string) =>
    req(`/equipamento/${id}/revogar`, { method: 'PATCH' }),
  // Desfaz uma revogação recente (até 30 dias, ERR-236). PDV/salão/estação voltam com `codigo` novo.
  reativarEquipamento: (id: string) =>
    req(`/equipamento/${id}/reativar`, { method: 'PATCH' }),
  // "Configurar": nome de qualquer equipamento; setor e escopo do KDS; PDV principal do salão.
  // Só as chaves enviadas mudam.
  atualizarEquipamento: (id: string, body: Record<string, unknown>) =>
    req(`/equipamento/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  recebimentos: () => req('/recebimentos'),
  recebimento: (id: string) => req(`/recebimentos/${id}`),
  criarRecebimento: (body: Record<string, unknown>) =>
    req('/recebimentos', { method: 'POST', body: JSON.stringify(body) }),
  // Com destilado na nota (mig 635), vai a prova de cada linha dele, ou que ela volta ao vendedor; sem nenhum, a chamada é a de sempre, sem corpo.
  confirmarRecebimento: (id: string, destilados: CorpoDoDestilado[] = []) =>
    req(`/recebimentos/${id}/confirmar`, { method: 'POST', ...(destilados.length ? { body: JSON.stringify({ destilados }) } : {}) }),
  lotes: () => req('/lotes'),
  etiquetas: () => req('/etiquetas'),
  turnos: () => req('/turnos'),
  colaboradores: () => req('/colaboradores'),
  definirSenhaColaborador: (id: string, body: { email?: string; senha?: string; gerar?: boolean }) =>
    req(`/colaboradores/${id}/senha`, { method: 'POST', body: JSON.stringify(body) }),
  // Os dados pessoais (mig 576; só na nuvem, só o presidente e o gerente): CPF (só os dígitos), sexo e nascimento, e o sinal
  // da escala que vem deles. O PUT leva só os campos que mudaram (ausente mantém; null apaga).
  dadosPessoais: (id: string) =>
    req(`/colaboradores/${encodeURIComponent(id)}/dados-pessoais`) as Promise<DadosPessoaisDoColaborador>,
  salvarDadosPessoais: (id: string, body: MudancaDosDadosPessoais) =>
    req(`/colaboradores/${encodeURIComponent(id)}/dados-pessoais`, { method: 'PUT', body: JSON.stringify(body) }) as Promise<DadosPessoaisDoColaborador>,
  unidades: () => req('/unidades'),
  criarUnidade: (body: { nome: string; tipo?: string; endereco?: string }) =>
    req('/unidades', { method: 'POST', body: JSON.stringify(body) }),
  atualizarUnidade: (id: string, body: { nome: string; tipo?: string; endereco?: string }) =>
    req(`/unidades/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removerUnidade: (id: string) => req(`/unidades/${id}`, { method: 'DELETE' }),
  // Vagas e candidatos (mig 389): Pessoas › Candidatos (logado; só na nuvem) e a página pública /v/<codigo>.
  vagasCandidatos: () => req('/vagas/candidatos'),
  // F5b: a condução dos aprovados (e dos contratados nos últimos 30 dias) — o valor informado na ficha × os dias da escala.
  vagasConducao: () => req('/vagas/candidatos/conducao') as Promise<ConducaoDosAprovados>,
  vagasCandidato: (id: string) => req(`/vagas/candidatos/${id}`),
  vagasSituacao: (id: string, situacao: string) =>
    req(`/vagas/candidatos/${id}/situacao`, { method: 'PATCH', body: JSON.stringify({ situacao }) }),
  vagasAnotar: (id: string, texto: string) =>
    req(`/vagas/candidatos/${id}/anotacao`, { method: 'POST', body: JSON.stringify({ texto }) }),
  vagasEntrevista: (id: string, quando: string) =>
    req(`/vagas/candidatos/${id}/entrevista`, { method: 'POST', body: JSON.stringify({ quando }) }),
  // F4: Contratar — cria o colaborador com o que a ficha tem (precisa também da permissão de Cadastros).
  vagasContratar: (id: string) =>
    req(`/vagas/candidatos/${id}/contratar`, { method: 'POST', body: '{}' }) as Promise<{ ok: boolean; colaboradorId: string; funcao: string | null; funcaoAchada: boolean; vinculo: string; jornadaTipo: string }>,
  // F2: medir de novo a distância até a loja (o mapa auto-hospedado) — devolve { km, minutos, falha, medindo, em }
  vagasMedirDistancia: (id: string) => req(`/vagas/candidatos/${id}/distancia`, { method: 'POST' }),
  vagasApagar: (id: string) => req(`/vagas/candidatos/${id}`, { method: 'DELETE' }),
  vagasAjustes: () => req('/vagas/pagina'),
  vagasSalvarAjustes: (body: Record<string, unknown>) => req('/vagas/pagina', { method: 'PUT', body: JSON.stringify(body) }),
  vagasQrs: () => req('/vagas/qr'),
  vagasCriarQr: (nome: string) => req('/vagas/qr', { method: 'POST', body: JSON.stringify({ nome }) }),
  vagasApagarQr: (id: string) => req(`/vagas/qr/${id}`, { method: 'DELETE' }),
  vagasPaginaPublica: (codigo: string) => pub(`/publico/vagas/${encodeURIComponent(codigo)}`),
  vagasEnviarFicha: (codigo: string, body: Record<string, unknown>) =>
    pub(`/publico/vagas/${encodeURIComponent(codigo)}/ficha`, { method: 'POST', body: JSON.stringify(body) }),
  // F5a (mig 430): a página aberta conta uma abertura (a página manda uma vez por aparelho por dia).
  vagasContarAbertura: (codigo: string, origem: string | null) =>
    pub(`/publico/vagas/${encodeURIComponent(codigo)}/abertura`, { method: 'POST', body: JSON.stringify({ origem }) }),
  // F4.2a (mig 433): a página do link com PIN do Mister (`/m/<código>`), sem login — a prova é o código mais o PIN.
  misterLinkVer: (codigo: string) => pub(`/publico/mister/link/${encodeURIComponent(codigo)}`) as Promise<VistaDoLinkDoMister>,
  misterLinkAutorizar: (codigo: string, pin: string) =>
    pub(`/publico/mister/link/${encodeURIComponent(codigo)}/autorizar`, { method: 'POST', body: JSON.stringify({ pin }) }) as Promise<VistaDoLinkDoMister>,
  misterLinkNaoAutorizar: (codigo: string) =>
    pub(`/publico/mister/link/${encodeURIComponent(codigo)}/nao-autorizar`, { method: 'POST', body: '{}' }) as Promise<VistaDoLinkDoMister>,
  // M3c (mig 443): a página do link para encaminhar do Mister (`/m/r/<código>`), sem login — a foto do relatório e o PDF dela.
  misterRelatorioPublico: (codigo: string) => pub(`/publico/mister/relatorio/${encodeURIComponent(codigo)}`) as Promise<VistaDoRelatorioPublico>,
  misterRelatorioPublicoPdf: async (codigo: string): Promise<Blob> => {
    const res = await fetch(`${apiBase()}/publico/mister/relatorio/${encodeURIComponent(codigo)}/pdf`);
    if (res.status === 429) throw muitasChamadas();
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { message?: unknown };
      throw new ApiError({ status: res.status, message: typeof j?.message === 'string' ? j.message : `Erro ${res.status} ao gerar o PDF` });
    }
    return res.blob();
  },
  // F5a: "De onde vêm as fichas" — aberturas e fichas por origem no período.
  vagasAberturas: (dias: number) => req(`/vagas/aberturas?dias=${dias}`) as Promise<AberturasDaPagina>,
  // F4b, parte 1: avisar o banco de talentos de uma função aberta (pelo WhatsApp de quem avisa) e "Marquei como avisado".
  vagasAvisoDoBanco: (funcao?: string | null) =>
    req(`/vagas/banco/aviso${funcao ? `?funcao=${encodeURIComponent(funcao)}` : ''}`) as Promise<AvisoDoBanco>,
  vagasMarcarAvisado: (candidatoId: string, funcao: string) =>
    req('/vagas/banco/aviso', { method: 'POST', body: JSON.stringify({ candidatoId, funcao }) }) as Promise<{ ok: boolean; jaAvisado: boolean }>,
  // F4b parte 2 (mig 438): o aviso pelo número de marketing da loja (a fila) e o pedido do modelo `vaga_aberta` à Meta.
  vagasAvisarPeloMarketing: (funcao: string, candidatoIds: string[]) =>
    req('/vagas/banco/aviso/fila', { method: 'POST', body: JSON.stringify({ funcao, candidatoIds }) }) as Promise<{ entraram: number; ficaramDeFora: number }>,
  vagasPedirModeloDaVaga: () => req('/vagas/banco/aviso/modelo', { method: 'POST', body: '{}' }) as Promise<{ via: string; motivo: string | null }>,
  criarAlocacao: (body: Record<string, unknown>) =>
    req('/escala', { method: 'POST', body: JSON.stringify(body) }),
  alterarAlocacao: (id: string, body: Record<string, unknown>) =>
    req(`/escala/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removerAlocacao: (id: string) =>
    req(`/escala/${id}`, { method: 'DELETE' }),
  gerarEscala: (body: Record<string, unknown>) =>
    req('/escala/gerar', { method: 'POST', body: JSON.stringify(body) }),
  // O sinal de cada pessoa da loja em uso que a escala confere (mig 577): a prévia do "Gerar escala" usa a mesma regra do servidor.
  escalaRegrasDasPessoas: () => req('/escala/regras-das-pessoas') as Promise<RegraDaPessoaNaEscala[]>,
  // As regras da escala da loja e a conferência do período (mig 604, só nuvem; presidente e gerente). O mudar e o excluir levam a
  // versão que a tela mostrou: se outra pessoa mudou no meio, o servidor responde 409.
  escalaRegrasDaLoja: () => req('/escala/regras-da-loja') as Promise<RegrasDaEscala>,
  escalaCriarRegra: (body: Record<string, unknown>) =>
    req('/escala/regras-da-loja', { method: 'POST', body: JSON.stringify(body) }) as Promise<RegraDaEscala>,
  escalaMudarRegra: (id: string, body: Record<string, unknown>) =>
    req(`/escala/regras-da-loja/${id}`, { method: 'PATCH', body: JSON.stringify(body) }) as Promise<RegraDaEscala>,
  escalaExcluirRegra: (id: string, versao: string) =>
    req(`/escala/regras-da-loja/${id}?versao=${encodeURIComponent(versao)}`, { method: 'DELETE' }) as Promise<{ ok: boolean; id: string }>,
  // O "Está certo" da conversa (fase E4): as regras dos cartões marcados e as que elas trocam (pausadas), numa gravação só.
  escalaGuardarRegras: (body: { lojaId: string; regras: Record<string, unknown>[]; pausar: { id: string; versao: string }[] }) =>
    req('/escala/regras-da-loja/conjunto', { method: 'POST', body: JSON.stringify(body) }) as Promise<{ criadas: number; jaValiam: number; pausadas: number }>,
  // A conversa com IA (mig 606): o estado nesta loja, ligar ou desligar (só o presidente) e ler uma mensagem (nada é gravado).
  escalaConversa: () => req('/escala/conversa') as Promise<EstadoDaConversa>,
  escalaLigarConversa: (body: { lojaId: string; ligada: boolean }) => req('/escala/conversa', { method: 'PATCH', body: JSON.stringify(body) }) as Promise<EstadoDaConversa>,
  escalaEntender: (body: { lojaId: string; texto: string; antes: FalaDaConversa[]; de?: string; ate?: string }) =>
    req('/escala/entender', { method: 'POST', body: JSON.stringify(body) }) as Promise<LeituraDaConversa & { restam: number }>,
  escalaConferir: (de: string, ate: string) => req(`/escala/conferir?de=${de}&ate=${ate}`) as Promise<Conferencia>,
  // Montar a escala (fase E2, mig 606): `chave` repete o mesmo pedido sem montar duas vezes; a montagem se acompanha pelo id.
  escalaPreparoDaMontagem: () => req('/escala/montar') as Promise<PreparoDaMontagem>,
  escalaMontar: (body: { lojaId: string; de: string; ate: string; pessoas: string[]; modo: ModoDaMontagem; chave: string }) =>
    req('/escala/montar', { method: 'POST', body: JSON.stringify(body) }) as Promise<{ id: string; situacao: string; repetido: boolean }>,
  escalaMontagem: (id: string) => req(`/escala/montagens/${encodeURIComponent(id)}`) as Promise<Montagem>,
  escalaPinDaMontagem: (id: string) => req(`/escala/montagens/${encodeURIComponent(id)}/pin`) as Promise<PinDaPagina>,
  escalaPublicarMontagem: (id: string, body: { pin: string; criarVagas: boolean }) =>
    req(`/escala/montagens/${encodeURIComponent(id)}/publicar`, { method: 'POST', body: JSON.stringify(body) }) as Promise<Publicacao>,
  editarHorarioAlocacao: (id: string, body: Record<string, unknown>) =>
    req(`/escala/${id}/horario`, { method: 'PATCH', body: JSON.stringify(body) }),
  marcarPresenca: (id: string, body: Record<string, unknown>) =>
    req(`/escala/${id}/presenca`, { method: 'PATCH', body: JSON.stringify(body) }),
  faltasEscala: (de?: string, ate?: string) => {
    const p = new URLSearchParams();
    if (de) p.set('de', de);
    if (ate) p.set('ate', ate);
    const q = p.toString();
    return req(`/escala/faltas${q ? `?${q}` : ''}`);
  },
  criarTarefaDef: (body: Record<string, unknown>) =>
    req('/tarefas', { method: 'POST', body: JSON.stringify(body) }),
  instanciarTarefa: (body: Record<string, unknown>) =>
    req('/tarefas-instancias/instanciar', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  // `marcas` e `mesmaFoto` só vão quando há: a mesma foto de outro dia responde 409 `FOTO_REPETIDA`, e "é esta mesmo" a deixa passar (mig 654).
  concluirTarefa: (id: string, estado: string, motivo?: string, fotos?: string[], marcas?: MarcaDaFoto[], mesmaFoto?: boolean) =>
    req(`/tarefas-instancias/${id}/estado`, {
      method: 'PATCH',
      body: JSON.stringify({ estado, motivo, fotos, marcas, mesmaFoto: mesmaFoto || undefined }),
    }),
  // Escalados de uma função (+setor) numa data, para escolher o responsável.
  tarefaResponsaveis: (data: string, funcaoId: string, setorId?: string) => {
    const p = new URLSearchParams({ data, funcaoId });
    if (setorId) p.set('setorId', setorId);
    return req(`/tarefas-instancias/responsaveis?${p.toString()}`);
  },
  editarTarefa: (id: string, body: Record<string, unknown>) =>
    req(`/tarefas-instancias/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  excluirTarefa: (id: string, motivo: string) =>
    req(`/tarefas-instancias/${id}`, { method: 'DELETE', body: JSON.stringify({ motivo }) }),
  politicaFotoTarefa: () => req('/tarefas-instancias/politica-foto'),
  setPoliticaFotoTarefa: (body: { conclusao?: boolean; parcial?: boolean }) =>
    req('/tarefas-instancias/politica-foto', { method: 'POST', body: JSON.stringify(body) }),
  // O KDS FÍSICO pelo token do aparelho (KDS-R2-07-b): os avisos guardados que esperam o "Ciente" (a TV box que esteve sem
  // conexão recupera o urgente) e o "Ciente" que vale para todas as telas. A empresa, a loja e o KDS saem do token.
  kdsAparelhoAvisosPendentes: (tokenAparelho: string, tipos?: string[]) =>
    reqAparelho(`/producao/aparelho/avisos/pendentes${tipos ? `?tipos=${encodeURIComponent(tipos.join(','))}` : ''}`, tokenAparelho),
  kdsAparelhoAvisoCiente: (tokenAparelho: string, id: string) =>
    reqAparelho(`/producao/aparelho/avisos/${encodeURIComponent(id)}/ciente`, tokenAparelho, { method: 'POST', body: '{}' }),
  // EDGE-R5-06: instalar ou agendar confirmando a VERSÃO revertida (a confirmação diz a versão a que se aplica).
  edgeAplicarAtualizacaoConfirmando: (opts: { forcar?: boolean; agendarPara?: string; versaoConfirmada: string }) =>
    req('/edge/atualizacao/aplicar', { method: 'POST', body: JSON.stringify(opts) }),
  // EDGE-R1-60: a saúde do servidor (cópia, disco, dados) pela fonte do AMBIENTE — no servidor da loja, a última medição pela API
  // local (`edge/saude`, funciona sem internet; `minha-loja/servidor` é só da nuvem e dava 404 ali); na nuvem, a última batida.
  saudeDoServidor: () => req(ehEdge() ? '/edge/saude' : '/minha-loja/servidor'),
};

/**
 * Quem está nesta sessão (o colaborador): o `sub` do token ou o `colaboradorId` do /auth/me. Só para prender à PESSOA o que a
 * tela guarda entre recarregamentos (a tentativa pendente da leitura da etiqueta, EST-R3-04) — nunca para decidir acesso.
 */
export function getColaboradorDaSessao(): string | null {
  const p = lerPayload();
  const id = p?.sub ?? p?.colaboradorId ?? null;
  return typeof id === 'string' && id ? id : null;
}
