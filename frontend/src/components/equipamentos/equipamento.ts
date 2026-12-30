import type { Tom } from '@/components/ui/lista';
import { COMO_RESPONDER_PELA_99, COMO_RETOMAR_A_PONTE } from '@/lib/ponte-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que as partes da tela de Equipamentos têm em comum: os tipos, a situação de cada equipamento
// e como ele se apresenta numa linha.

export const TIPOS = [
  { value: 'pdv', label: 'Terminal de PDV (caixa)' },
  { value: 'salao', label: 'Sub-PDV Salão (garçom)' },
  { value: 'terminal_ponto', label: 'Terminal de Ponto' },
  { value: 'kds', label: 'KDS (cozinha)' },
  { value: 'tela_senhas', label: 'Tela de senhas (TV)' },
  // O celular do app "Regem Atendimento" (mig 353): pareia por código e cada pessoa entra com o PIN.
  { value: 'atendimento', label: 'App de atendimento (celular)' },
  // O programa da ponte do chat do iFood e da 99 (mig 366): pareia por código, no PC da loja, sem login de pessoa.
  { value: 'ponte_chat', label: 'Ponte do chat (iFood e 99, no PC)' },
  { value: 'impressora', label: 'Impressora térmica' },
  { value: 'estacao_impressao', label: 'Estação de impressão (PC com impressora)' },
  { value: 'servidor_local', label: 'Servidor local (edge)' },
];

/**
 * Os tipos que só o presidente cadastra pela tela — a MESMA regra do servidor (`equipamento.controller.ts`, `criar`: "Só o
 * presidente cadastra um servidor da loja", 403 para gerente, suporte e os outros). O token do servidor da loja lê e grava a
 * empresa inteira; o gerente instala o servidor pelo instalador, que confere a conta e não devolve o token ao navegador.
 * EDGE-R1-72 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): a lista oferecia "Servidor local" ao gerente e o
 * salvar voltava 403.
 */
export const TIPOS_SO_DO_PRESIDENTE: readonly string[] = ['servidor_local'];
export const podeCadastrarTipo = (tipo: string, categoria: string | null | undefined) =>
  !TIPOS_SO_DO_PRESIDENTE.includes(tipo) || categoria === 'presidente';

/** O que `/equipamento/edge-ativo` responde: `ativo` = algum servidor da empresa; por loja, as lojas com servidor ligado. */
export type ServidorAtivo = { ativo?: boolean; unidades?: string[]; semUnidade?: boolean } | null | undefined;

/**
 * A loja deste equipamento tem servidor da loja ligado? A MESMA regra do servidor (`common/edge-ativo.ts`, `edgeAtivo` com a
 * loja do registro): com loja, vale o servidor DELA — ou um servidor sem loja (batida do formato antigo, vale para todas);
 * sem loja, qualquer servidor da empresa (V4/V53). Servidor antigo, que só manda `ativo`: vale o da empresa, como antes.
 * EDGE-R1-76 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): o servidor da loja A impedia parear a TV da loja B.
 */
export function servidorAtivoNaLoja(s: ServidorAtivo, unidadeId: string | null | undefined): boolean {
  if (!s?.ativo) return false;
  if (!unidadeId || !Array.isArray(s.unidades)) return true;
  return !!s.semUnidade || s.unidades.includes(unidadeId);
}
/** Os tipos configurados no servidor da loja quando ele está ligado (a nuvem recusa — `garantirConfigLocal`). */
export const TIPOS_DO_SERVIDOR_DA_LOJA: readonly string[] = ['impressora', 'kds', 'estacao_impressao', 'tela_senhas'];

// ───────────── A presença do servidor da loja que não foi lida (EDGE-R3-12, auditoria do Edge R3, PDF 6062b7b7, 09/12/2026; V37) ─────────────
// Na nuvem, a 1ª leitura de `/equipamento/edge-ativo` que falhava deixava a presença em `null` — o mesmo que "nenhuma loja com
// servidor": a TV da loja COM servidor oferecia "Gerar código" e "Configurar", sem aviso nem "Tentar de novo", e filtrar a loja
// não mudava nada até uma recarga dar certo. Agora a presença tem três estados — LIGADA, DESLIGADA e DESCONHECIDA (ainda não lida,
// ou a leitura falhou sem uma boa antes). Desconhecida suspende SÓ o que depende de onde o equipamento se configura (gerar código,
// configurar, ajustes da tela, reativar e o cadastro de impressora, KDS, estação e tela de senhas); o resto segue. A falha de
// passagem depois de uma leitura boa guarda a dela, com o aviso; a recusa (4xx) e a resposta fora do formato não valem como
// leitura. O servidor confere a presença de novo em cada porta (`garantirConfigLocal`) — a tela é que não pode orientar errado.

/** A presença na tela: a última resposta boa (`servidor`), se já houve uma (`lida`) e se a última leitura falhou (`falhou`). */
export type PresencaLida = { servidor: ServidorAtivo; lida: boolean; falhou: boolean };
/** Antes da 1ª resposta: desconhecida, sem aviso (a leitura está a caminho). */
export const PRESENCA_AINDA_NAO_LIDA: PresencaLida = { servidor: null, lida: false, falhou: false };

/** A resposta serve como leitura? Um objeto com `ativo` verdadeiro ou falso (o servidor antigo manda só ele). */
const ehRespostaDePresenca = (r: unknown): r is NonNullable<ServidorAtivo> =>
  !!r && typeof r === 'object' && typeof (r as { ativo?: unknown }).ativo === 'boolean';

/** A presença depois de uma resposta 200: a resposta (se está no formato); fora dele, é falha — fica a de antes, com o aviso. */
export function presencaDepoisDaLeitura(antes: PresencaLida, r: unknown): PresencaLida {
  return ehRespostaDePresenca(r) ? { servidor: r, lida: true, falhou: false } : { ...antes, falhou: true };
}

/**
 * A presença depois de uma leitura que falhou: a falha de passagem (rede, 408, 429, 5xx) guarda a última leitura boa (se houver),
 * com o aviso; a recusa (4xx) esquece — fica desconhecida (a mesma régua da lista, `falhaDePassagemDaLista`).
 */
export function presencaDepoisDaFalha(antes: PresencaLida, e: unknown): PresencaLida {
  return falhaDePassagemDaLista(e) ? { ...antes, falhou: true } : { servidor: null, lida: false, falhou: true };
}

/** A presença do servidor na loja do equipamento: ligada, desligada ou desconhecida (nunca o "desligada" por não ter lido). */
export function presencaNaLoja(p: PresencaLida, unidadeId: string | null | undefined): 'ligada' | 'desligada' | 'desconhecida' {
  if (!p.lida) return 'desconhecida';
  return servidorAtivoNaLoja(p.servidor, unidadeId) ? 'ligada' : 'desligada';
}

/**
 * Onde o equipamento se configura: `aqui` (por esta tela), `no_servidor_da_loja` (a loja dele tem servidor ligado e o tipo é dos
 * que o servidor da loja guarda) ou `nao_se_sabe` (um desses tipos com a presença desconhecida). Os outros tipos, e tudo no próprio
 * servidor da loja (`noServidorDaLoja` — lá a presença não conta: a configuração é dele), são `aqui`.
 */
export type OndeSeConfigura = 'aqui' | 'no_servidor_da_loja' | 'nao_se_sabe';
export function ondeSeConfigura(
  e: { tipo?: string | null; unidadeId?: string | null } | null | undefined,
  p: PresencaLida,
  noServidorDaLoja: boolean,
): OndeSeConfigura {
  if (noServidorDaLoja || !TIPOS_DO_SERVIDOR_DA_LOJA.includes(String(e?.tipo ?? ''))) return 'aqui';
  const na = presencaNaLoja(p, e?.unidadeId ?? null);
  return na === 'ligada' ? 'no_servidor_da_loja' : na === 'desligada' ? 'aqui' : 'nao_se_sabe';
}

/** As ações da linha de um equipamento, na ordem em que aparecem. */
export type AcaoDoEquipamento = 'imprimir_teste' | 'ajustes_da_tela' | 'gerar_codigo' | 'configurar' | 'revogar' | 'reativar';

/**
 * As ações que a linha oferece. `pode` = o perfil mexe no cadastro; `desatualizada` = a lista é a da última leitura, só para
 * consulta (EDGE-R2-31); `noServidorDaLoja` = a tela roda no servidor da loja (o celular do app e a ponte do chat só pela nuvem).
 * Gerar código, configurar, os ajustes da tela e reativar dependem de onde o equipamento se configura: só com ele `aqui`. Com a
 * presença desconhecida, eles esperam; imprimir teste e revogar seguem (EDGE-R3-12).
 */
export function acoesDoEquipamento(
  e: any,
  c: { pode: boolean; desatualizada: boolean; noServidorDaLoja: boolean; presenca: PresencaLida },
): AcaoDoEquipamento[] {
  const soPelaNuvem = c.noServidorDaLoja && (e.tipo === 'atendimento' || e.tipo === 'ponte_chat');
  if (!c.pode || c.desatualizada || soPelaNuvem) return [];
  const aqui = ondeSeConfigura(e, c.presenca, c.noServidorDaLoja) === 'aqui';
  // Revogado há até 30 dias: dá para desfazer (ERR-236) — onde se configura (impressora/KDS/estação de loja com servidor, nele).
  if (!e.ativo) return podeReativar(e) && aqui ? ['reativar'] : [];
  const acoes: AcaoDoEquipamento[] = [];
  if (e.tipo === 'impressora') acoes.push('imprimir_teste');
  if (e.tipo === 'tela_senhas' && aqui) acoes.push('ajustes_da_tela');
  if ((['pdv', 'salao'].includes(e.tipo) && !ehGogem(e)) || (['estacao_impressao', 'tela_senhas', 'atendimento', 'ponte_chat'].includes(e.tipo) && aqui))
    acoes.push('gerar_codigo');
  if (aqui) acoes.push('configurar');
  if (!e.padrao) acoes.push('revogar');
  return acoes;
}

/** O que espera a presença em Configurações › Equipamentos (o padrão do aviso) e em Impressoras e cupons › Impressoras. */
export const SUSPENSO_EM_EQUIPAMENTOS = 'gerar código, configurar e reativar impressoras, KDS, estações de impressão e telas de senhas';
export const SUSPENSO_EM_IMPRESSORAS = 'cadastrar, editar, ativar e excluir impressoras';

/**
 * O aviso da presença que não foi lida (V37: "não li" ≠ desligada), ou `null` com a leitura em dia. Sem leitura boa, diz o que fica
 * suspenso (`suspenso`: o que a tela oferece que depende da presença); com uma, que a tela segue com ela.
 */
export function avisoDaPresenca(p: PresencaLida, suspenso: string = SUSPENSO_EM_EQUIPAMENTOS): string | null {
  if (!p.falhou) return null;
  return p.lida
    ? 'Não foi possível atualizar quais lojas têm servidor local (edge) ligado — mostrando a última leitura.'
    : `Não foi possível saber quais lojas têm servidor local (edge) ligado. Até conseguir, ${suspenso} ficam suspensos — na loja com servidor, isso se faz nele, não aqui.`;
}

/**
 * Impressoras e cupons › Impressoras (lateral F-L1 do EDGE-R3-12, auditoria do Edge R3, 09/12/2026; V37): o que a lista oferece,
 * pela MESMA regra de Equipamentos (`ondeSeConfigura` com o tipo `impressora`) — antes a página lia a presença com
 * `.catch(() => {})`, e a 1ª falha deixava as impressoras da loja com servidor editáveis na nuvem, sem aviso.
 *  • `travada`: o servidor está ligado na loja dela (a faixa "somente leitura" e a edição no servidor da loja);
 *  • `podeEditar` (a chave "Ativa", "Editar" e "Excluir"): só onde ela se configura AQUI — nunca com a presença desconhecida. O
 *    servidor confere pela loja da impressora (`salvarImpressora`/`removerImpressora` → `garantirConfigLocalDoEquipamento`);
 *  • `podeCriar` (o "＋ Impressora"): a impressora nova daqui vai SEM loja, e o servidor a confere pela empresa inteira
 *    (`salvarImpressora` → `garantirConfigLocal(tenantId, undefined, null)`) — por isso pergunta sem loja.
 * O "Imprimir teste" não depende do lugar e fica fora daqui.
 */
export function regraDasImpressoras(c: { pode: boolean; presenca: PresencaLida; noServidorDaLoja: boolean }) {
  const onde = (unidadeId: unknown) => ondeSeConfigura({ tipo: 'impressora', unidadeId: unidadeId ? String(unidadeId) : null }, c.presenca, c.noServidorDaLoja);
  return {
    travada: (i: any) => onde(i?.unidadeId) === 'no_servidor_da_loja',
    podeEditar: (i: any) => c.pode && onde(i?.unidadeId) === 'aqui',
    podeCriar: c.pode && onde(null) === 'aqui',
  };
}

/**
 * "Novo PC com impressora" (lateral F-L2 do EDGE-R3-12, auditoria do Edge R3, 09/12/2026; V37/V39): onde o assistente pode fazer
 * o que faz — criar a estação de impressão (ou gerar o código da que já existe, ou reativá-la) e ligar a ela as impressoras do
 * Windows. O servidor recusa cada passo com o servidor ligado na loja que decide, e são duas (`equipamento.service.ts`):
 *  • a da ESTAÇÃO: `criar` com a loja escolhida (`garantirConfigLocal(tenantId, dto.tipo, dto.unidadeId ?? null)`); a que já
 *    existe, pela loja DELA (`gerarCodigo`/`reativar` → `garantirConfigLocal(tenantId, tipo, unidadeId ?? null)`);
 *  • a ESCOLHIDA no assistente, das impressoras novas (`salvarImpressora` sem id → `garantirConfigLocal(tenantId, undefined,
 *    unidadeId || null)`).
 * Vale o mais restrito das duas (a estação sem loja = a empresa inteira). No servidor da loja, sempre aqui.
 */
export function ondeSeCadastraONovoPc(
  c: { estacao?: { unidadeId?: string | null } | null; unidadeId: string | null | undefined },
  presenca: PresencaLida,
  noServidorDaLoja: boolean,
): OndeSeConfigura {
  const lojas = [c.unidadeId || null, ...(c.estacao ? [c.estacao.unidadeId || null] : [])];
  const ondes = lojas.map((unidadeId) => ondeSeConfigura({ tipo: 'estacao_impressao', unidadeId }, presenca, noServidorDaLoja));
  return ondes.includes('nao_se_sabe') ? 'nao_se_sabe' : ondes.includes('no_servidor_da_loja') ? 'no_servidor_da_loja' : 'aqui';
}

const TIPO_LABEL: Record<string, string> = {
  pdv: 'Terminal de PDV',
  salao: 'Sub-PDV Salão',
  terminal_ponto: 'Terminal de Ponto',
  kds: 'KDS',
  tela_senhas: 'Tela de senhas',
  atendimento: 'App de atendimento',
  ponte_chat: 'Ponte do chat',
  impressora: 'Impressora',
  estacao_impressao: 'Estação de impressão',
  servidor_local: 'Servidor local',
  ponto_baixa: 'Ponto de baixa',
  totem: 'Totem', // vem da distribuição (GoGeM); a tela mostrava o texto cru
};
export const tipoDe = (e: any): string => TIPO_LABEL[e.tipo] ?? String(e.tipo);
export const ESCOPOS = [
  { v: 'producao', rotulo: 'Produção (pedidos)' },
  { v: 'entrega', rotulo: 'Entrega (retirada por senha)' },
  { v: 'avisos', rotulo: 'Só avisos (tarefas/picos)' },
  { v: 'despacho', rotulo: 'Despacho (vê o pedido inteiro)' },
];
export const ETAPAS = [
  { v: 'preparo', rotulo: 'ao iniciar preparo' },
  { v: 'pronto', rotulo: 'ao ficar pronto' },
  { v: 'entregue', rotulo: 'ao despachar/entregar' },
];
export const ehGogem = (e: any) => e.integrador === 'gogem';
/** Uma impressora só tem para onde imprimir se: rede → tem IP; local → tem nome no Windows. */
export const alvoValido = (e: any) => (e.conexao === 'local' ? !!e.dispositivo : !!e.host);
/**
 * Os KDS e impressoras para escolher como DESTINO DE PRODUÇÃO (setor, produto, opção,
 * direcionamento): só os em uso. Um destino já marcado que saiu de uso continua na lista para ser
 * desmarcado — o servidor recusa salvar com ele (`common/destino-producao.ts`).
 */
export const destinosParaEscolher = (todos: any[], marcados: string[] = []) =>
  todos.filter((e) => (e.tipo === 'kds' || e.tipo === 'impressora') && (e.ativo !== false || marcados.includes(e.id)));
/** Fora de uso = revogado (Equipamentos) ou desligado (Impressoras e cupons): os dois gravam `ativo = false`. */
export const foraDeUso = (e: any) => e?.ativo === false;
/** Só as impressoras desta loja (ou sem loja) — o servidor recusa a de outra loja. */
export const daLoja = (unidadeId: string | null | undefined) => (e: any) => !unidadeId || !e.unidadeId || e.unidadeId === unidadeId;

export type SituacaoEq = 'ativo' | 'atencao' | 'nunca' | 'mudo' | 'revogado';
export const SITUACAO: Record<SituacaoEq, { tom: Tom; rotulo: string }> = {
  ativo: { tom: 'ok', rotulo: 'ativo' },
  atencao: { tom: 'aviso', rotulo: 'precisa de atenção' },
  nunca: { tom: 'aviso', rotulo: 'nunca conectou' },
  mudo: { tom: 'critico', rotulo: 'sem responder' },
  revogado: { tom: 'neutro', rotulo: 'revogado' },
};

/**
 * Marca no mapa de estados das impressoras: a leitura do estado FALHOU e não há leitura anterior (IMP-R1-25 da auditoria da
 * Impressão, 28/11/2026). Antes a falha virava um mapa vazio e a impressora sem papel passava a selo verde "ativo".
 */
export const ESTADO_NAO_LIDO = '__estado_nao_lido__';

// O que a impressora RESPONDEU (mig 324; `ESTADOS_IMPRESSORA` do servidor). "pronta" não vira selo.
export const ESTADO_IMPRESSORA: Record<string, { tom: Tom; rotulo: string }> = {
  papel_acabando: { tom: 'aviso', rotulo: 'papel acabando' },
  sem_papel: { tom: 'critico', rotulo: 'sem papel' },
  tampa_aberta: { tom: 'critico', rotulo: 'tampa aberta' },
  erro: { tom: 'critico', rotulo: 'erro na impressora' },
  parada: { tom: 'critico', rotulo: 'parada' },
  sem_resposta: { tom: 'critico', rotulo: 'sem resposta' },
};

/** A estação bate a cada minuto (`ESTACAO_BATIDA_MS`); sem batida por 3 min, está fora. */
export const ESTACAO_FORA_MIN = 3;
const estacaoDe = (id: string | null | undefined, todos: any[]) => (id ? todos.find((x) => x.id === id) : undefined);
const estacaoNoAr = (s: any) => !!s?.ativo && !!s.estacao?.vistoEm && minutosDesde(s.estacao.vistoEm) < ESTACAO_FORA_MIN;

/**
 * Presença (conexão PC ↔ servidor, mig nenhuma — `e.presenca` vem da lista): o app aberto avisa o servidor
 * da loja a cada 30 s e a estação, na batida de cada minuto. Visto há menos de 3 min = "conectado agora".
 * O "último uso" só marcava operação: o PC ligado e parado parecia "nunca usado" e foi revogado (ERR-248).
 */
export const CONECTADO_MIN = 3;
export const conectadoAgora = (e: any) => !!e?.presenca?.vistoEm && minutosDesde(e.presenca.vistoEm) < CONECTADO_MIN;
const TEM_PRESENCA = ['pdv', 'salao', 'estacao_impressao'];

/**
 * A situação do equipamento. A impressora não "conecta" (quem fala com ela é o servidor ou a
 * estação): vale o estado da última impressão e o que ela respondeu — `estado` vem de
 * `/impressao/impressoras/estado`, por id. A estação, pela última batida (`e.estacao`).
 */
export function situacaoDe(e: any, estado: Record<string, any>, todos: any[] = []): SituacaoEq {
  if (!e.ativo) return 'revogado';
  // Tela de senhas (mig 337): não grava presença (ERR-235) — vale se já trocou o código pelo segredo.
  if (e.tipo === 'tela_senhas') return e.pareado ? 'ativo' : 'nunca';
  // O celular do app de atendimento (mig 353): vale se já trocou o código pelo segredo (o "último uso" é a última entrada).
  if (e.tipo === 'atendimento') return e.pareado ? 'ativo' : 'nunca';
  // A ponte do chat (mig 366): pareada = trocou o código pelo segredo. Na nuvem vem o sinal de vida dela (`e.ponte`, peça
  // 6 do protótipo de conexão): viva (sinal há até 2 min) = ativa; já deu sinal e parou = sem responder; pareada e nunca
  // deu sinal = nunca conectou. No servidor da loja o sinal não vem (as tabelas da ponte são da nuvem): vale o pareamento.
  if (e.tipo === 'ponte_chat') {
    if (!e.pareado) return 'nunca';
    if (!e.ponte) return 'ativo';
    if (!e.ponte.vistoEm) return 'nunca';
    return e.ponte.viva ? 'ativo' : 'mudo';
  }
  if (e.tipo === 'estacao_impressao') {
    if (estacaoNoAr(e) || conectadoAgora(e)) return 'ativo';
    return e.estacao?.vistoEm || e.pareado ? 'mudo' : 'nunca';
  }
  if (e.tipo === 'impressora') {
    // A leitura do estado falhou e não há leitura anterior: "precisa de atenção", nunca "ativo" (IMP-R1-25).
    if (estado[ESTADO_NAO_LIDO]) return 'atencao';
    const s = estado[e.id];
    if (s?.semResponder) return 'mudo';
    if (s?.estado && ESTADO_IMPRESSORA[s.estado]) return 'atencao';
    if (e.estacaoId && !estacaoNoAr(estacaoDe(e.estacaoId, todos))) return 'atencao';
    return 'ativo';
  }
  // Servidor da loja: pela saúde que ele manda (`e.servidor`, só na nuvem). Antes ele saía sempre
  // "nunca conectou" — e o dono revogou um servidor em uso achando que estava parado (ERR-236).
  if (e.tipo === 'servidor_local' && !ehGogem(e) && e.servidor?.vistoEm) return minutosDesde(e.servidor.vistoEm) < SERVIDOR_FORA_MIN ? 'ativo' : 'mudo';
  return ultimoSinal(e) ? 'ativo' : 'nunca';
}

/**
 * O sinal mais recente do equipamento, venha de onde vier: a conexão do app (`ultimoPing`), o uso
 * da credencial do PC (`ultimoUsoEm` — o PDV que só usa o modo local grava no servidor da loja, e
 * sobe), o GoGeM, a saúde do servidor da loja, a batida da estação. ERR-236: só o `ultimoPing`
 * contava e o PDV em uso aparecia "nunca conectou".
 */
export function ultimoSinal(e: any): string | null {
  const t = [e.ultimoPing, e.ultimoUsoEm, e.integradorVistoEm, e.servidor?.vistoEm, e.estacao?.vistoEm, e.presenca?.vistoEm, e.ponte?.vistoEm]
    .filter(Boolean)
    .map((x: string) => new Date(x).getTime())
    .filter((n: number) => !Number.isNaN(n));
  return t.length ? new Date(Math.max(...t)).toISOString() : null;
}
/** O servidor da loja manda a saúde a cada ciclo; sem ela há 3 min, está sem responder (a janela da nuvem, `EDGE_JANELA_MIN`). */
export const SERVIDOR_FORA_MIN = 3;
/** "Reativar" vale até 30 dias depois da revogação — o mesmo número do servidor (`DIAS_PARA_REATIVAR`). */
export const DIAS_PARA_REATIVAR = 30;
export const podeReativar = (e: any) => !e.ativo && (!e.revogadoEm || minutosDesde(e.revogadoEm) <= DIAS_PARA_REATIVAR * 1440);

/** O selo da coluna "Situação": o estado que a impressora respondeu, ou a estação no ar / fora. */
export function seloDe(e: any, estado: Record<string, any>, todos: any[] = []): { tom: Tom; rotulo: string } {
  const sit = situacaoDe(e, estado, todos);
  if (sit !== 'revogado' && TEM_PRESENCA.includes(e.tipo) && conectadoAgora(e)) return { tom: 'ok', rotulo: 'conectado agora' };
  if (e.tipo === 'tela_senhas' && sit !== 'revogado') return sit === 'ativo' ? { tom: 'ok', rotulo: 'pareada' } : { tom: 'aviso', rotulo: 'falta parear' };
  if (e.tipo === 'atendimento' && sit !== 'revogado') return sit === 'ativo' ? { tom: 'ok', rotulo: 'pareado' } : { tom: 'aviso', rotulo: 'falta parear' };
  if (e.tipo === 'ponte_chat' && sit !== 'revogado') {
    if (!e.pareado) return { tom: 'aviso', rotulo: 'falta parear' };
    if (!e.ponte) return { tom: 'ok', rotulo: 'pareada' };
    if (sit === 'nunca') return { tom: 'aviso', rotulo: 'sem sinal ainda' };
    if (sit === 'mudo') return { tom: 'critico', rotulo: `sem sinal · há ${tempoDesde(e.ponte.vistoEm)}` };
    return seloDaPonteViva(e.ponte);
  }
  if (e.tipo === 'estacao_impressao') {
    if (sit === 'ativo') return { tom: 'ok', rotulo: 'no ar' };
    if (sit === 'mudo') return { tom: 'critico', rotulo: e.estacao?.vistoEm ? `fora · há ${tempoDesde(e.estacao.vistoEm)}` : 'fora' };
  }
  if (e.tipo === 'servidor_local' && sit === 'mudo' && e.servidor?.vistoEm) return { tom: 'critico', rotulo: `sem responder · há ${tempoDesde(e.servidor.vistoEm)}` };
  if (e.tipo === 'impressora' && sit === 'atencao') {
    if (estado[ESTADO_NAO_LIDO]) return { tom: 'aviso', rotulo: 'estado não lido' };
    const s = estado[e.id];
    if (s?.estado && ESTADO_IMPRESSORA[s.estado]) return ESTADO_IMPRESSORA[s.estado];
    return { tom: 'aviso', rotulo: 'esperando a estação' };
  }
  return SITUACAO[sit];
}

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const minutosDesde = (iso?: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000)) : 0);
const tempoDesde = (iso: string) => {
  const m = minutosDesde(iso);
  return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} dias`;
};

/** A coluna "Último acesso": para a impressora, a última impressão ou a fila parada. */
export function vistoDe(e: any, estado: Record<string, any>): string {
  if (e.tipo === 'estacao_impressao') return e.estacao?.vistoEm ? dataHora(e.estacao.vistoEm) : '—';
  if (e.tipo === 'impressora') {
    const s = estado[e.id];
    if (!s) return '—';
    if (s.pendentes > 0) return `${s.pendentes} ${s.pendentes === 1 ? 'ticket esperando' : 'tickets esperando'}${s.maisAntigoEm ? ` há ${minutosDesde(s.maisAntigoEm)} min` : ''}`;
    if (s.semResponder && s.ultimaFalhaEm) return `sem responder desde ${dataHora(s.ultimaFalhaEm)}`;
    return s.ultimoOkEm ? `última impressão ${dataHora(s.ultimoOkEm)}` : '—';
  }
  const visto = ultimoSinal(e);
  return visto ? dataHora(visto) : '—';
}

/**
 * A coluna "Conexão": para terminal e estação com presença, "agora" (ou "visto há N min"), o IP do PC e
 * por onde ele chega ao servidor (regem.local ou um IP); o resto, o último acesso de sempre.
 */
export function conexaoDe(e: any, estado: Record<string, any>): string {
  const p = e?.ativo !== false && TEM_PRESENCA.includes(e.tipo) ? e.presenca : null;
  if (!p?.vistoEm) return vistoDe(e, estado);
  const quando = conectadoAgora(e) ? 'agora' : `visto ${haQuanto(p.vistoEm)}`;
  return [quando, p.ip, p.endereco ? `por ${p.endereco}` : ''].filter(Boolean).join(' · ');
}

// ───────────── A ponte do chat no PC (peça 6 do protótipo de conexão, `mockups/regem-conexao-servidor.html` #p7) ─────────────
// `e.ponte` vem da nuvem (`sinaisDasPontes`): o PC, o sinal, os logins, o papel de AGORA por canal conectado (a regra única
// `quemResponde`) e o movimento de hoje.

type CanalPonte = 'ifood' | '99food';
const CANAIS_PONTE: CanalPonte[] = ['ifood', '99food'];
const COM_ARTIGO: Record<CanalPonte, string> = { ifood: 'o iFood', '99food': 'a 99' };
const DE: Record<CanalPonte, string> = { ifood: 'do iFood', '99food': 'da 99' };
const EM: Record<CanalPonte, string> = { ifood: 'no iFood', '99food': 'na 99' };
const juntar = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}` : xs[0] ?? '');
const canaisCom = (p: any, papel: string) => CANAIS_PONTE.filter((c) => p?.canais?.[c] === papel);

/** A página do canal não abriu na ponte deste PC (ERR-2103): está sem o chat, mas não por falta de login. */
const naoAbriu = (p: any, c: CanalPonte): boolean => p?.naoAbriu?.includes(c) === true;

/** "iFood logado ✓ · 99 sem login": o que a ponte informou no último sinal (das plataformas conectadas ou logadas). */
export function loginsDaPonte(p: any): string {
  const ks = CANAIS_PONTE.filter((c) => (p?.canais && c in p.canais) || p?.logado?.[c]);
  // a 99 "só lendo" (4a): logada na janela da ponte, mas o envio por ela ainda não chegou
  return ks
    .map((c) =>
      c === 'ifood'
        ? `iFood ${p.logado?.ifood ? 'logado ✓' : naoAbriu(p, c) ? 'não abriu' : 'sem login'}`
        : `99 ${p.logado?.['99food'] ? 'logada ✓' : p.canais?.['99food'] === 'lendo' ? 'logada ✓ (só lendo)' : naoAbriu(p, c) ? 'não abriu' : 'sem login'}`,
    )
    .join(' · ');
}

/** O selo da ponte com sinal: quem responde, a reserva pronta, sem o chat (por quê) ou só no ar (canal nenhum conectado). */
function seloDaPonteViva(p: any): { tom: Tom; rotulo: string } {
  if (!p.ligada) return { tom: 'neutro', rotulo: 'no ar · ponte desligada' };
  // pausada pela pessoa no PC (mig 368): não lê nem responde — a reserva assume
  if (p.pausadaEm) return { tom: 'aviso', rotulo: `pausada neste PC · há ${tempoDesde(p.pausadaEm)}` };
  if (canaisCom(p, 'responde').length) return { tom: 'ok', rotulo: 'responde o chat' };
  if (canaisCom(p, 'reserva').length) return { tom: 'ok', rotulo: 'reserva pronta' };
  const fora = canaisCom(p, 'fora');
  if (fora.length) return { tom: 'aviso', rotulo: fora.every((c) => naoAbriu(p, c)) ? 'a página não abriu' : 'sem login' };
  if (canaisCom(p, 'lendo').length) return { tom: 'ok', rotulo: 'lê o chat' };
  return { tom: 'ok', rotulo: 'no ar' };
}

/**
 * O que a ponte faz agora, em palavras: "Lê e responde o iFood · última mensagem há 2 min · 3 recebidas e 2 enviadas
 * hoje"; a reserva "assume sozinha se a que responde ficar 2 min sem sinal" (a regra `VIVA_POR_MS`); sem login, o que fazer.
 */
export function detalheDaPonte(p: any): string {
  if (!p) return '';
  if (!p.ligada) return 'A ponte está desligada nos ajustes do Atendimento: o chat do iFood e da 99 não entra no Regem.';
  if (!p.viva)
    return p.vistoEm
      ? `Sem sinal há ${tempoDesde(p.vistoEm)}: o PC desligou ou o programa da ponte fechou.`
      : 'Pareada, mas o programa da ponte ainda não deu sinal neste PC.';
  if (p.pausadaEm)
    return `Pausada neste PC há ${tempoDesde(p.pausadaEm)}: não lê nem responde o chat (a reserva, se houver, assume). ${COMO_RETOMAR_A_PONTE}`;
  const partes: string[] = [];
  const responde = canaisCom(p, 'responde');
  const reserva = canaisCom(p, 'reserva');
  const fora = canaisCom(p, 'fora');
  const lendo = canaisCom(p, 'lendo');
  if (responde.length) partes.push(`Lê e responde ${juntar(responde.map((c) => COM_ARTIGO[c]))}`);
  if (reserva.length) partes.push(`Reserva ${juntar(reserva.map((c) => DE[c]))}: assume sozinha se a que responde ficar 2 min sem sinal`);
  if (lendo.length)
    partes.push(
      `Lê ${juntar(lendo.map((c) => COM_ARTIGO[c]))}, ainda sem enviar: ` +
        (lendo.includes('99food') ? `${COMO_RESPONDER_PELA_99} (ou responda pelo portal ${juntar(lendo.map((c) => DE[c]))})` : `responda pelo portal ${juntar(lendo.map((c) => DE[c]))}`),
    );
  const fechadas = fora.filter((c) => naoAbriu(p, c));
  const semLogin = fora.filter((c) => !naoAbriu(p, c));
  if (fechadas.length) partes.push(`A página ${juntar(fechadas.map((c) => DE[c]))} não abriu (não é o login): a ponte tenta de novo sozinha`);
  if (semLogin.length) partes.push(`Sem login ${juntar(semLogin.map((c) => EM[c]))}: entre dentro da janela da ponte`);
  if (!responde.length && !reserva.length && !fora.length && !lendo.length) partes.push('No ar (nem o iFood nem a 99 estão conectados)');
  const h = p.hoje ?? {};
  if (h.ultimaEm) partes.push(`última mensagem do cliente ${minutosDesde(h.ultimaEm) < 1 ? 'agora' : `há ${tempoDesde(h.ultimaEm)}`}`);
  if (h.recebidas || h.enviadas) partes.push(`${h.recebidas ?? 0} recebidas e ${h.enviadas ?? 0} enviadas hoje`);
  return partes.join(' · ');
}

/** O nome do PC para comparar (o Windows não diferencia maiúsculas no nome da máquina). */
const nomeDoPc = (m: unknown) => (typeof m === 'string' ? m.trim().toLowerCase() : '');
/** A loja do registro para chave de grupo ('' = sem loja). */
const lojaDe = (e: any) => (e?.unidadeId ? String(e.unidadeId) : '');

/** Um PC da loja na visão "Por PC" de Equipamentos (protótipo de 20/10/2026, peça 3). */
export type GrupoPc = {
  chave: string;
  titulo: string;
  apoio: string;
  selo: { tom: Tom; rotulo: string } | null;
  itens: any[];
};

/**
 * Junta o que é do mesmo PC: o terminal (app aberto) e a estação falam com o servidor do mesmo IP; a
 * impressora vai junto da estação dela; impressora sem estação imprime pelo servidor da loja. Sem
 * presença agora (ou nunca), o terminal e a estação vão para "Sem sinal agora". KDS, ponto e o resto
 * ficam em "Outros aparelhos"; os revogados, num grupo à parte.
 *
 * EDGE-R1-64 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): duas lojas com a mesma faixa privada (o PDV
 * 192.168.0.21 nas duas) juntavam os PCs num cartão só, os dois servidores iam para o mesmo cartão e o cabeçalho do servidor
 * vinha do primeiro servidor da lista INTEIRA — com o filtro na loja B, o cartão do servidor B mostrava o nome e o IP do A.
 * Agora a chave do PC é a LOJA + o IP (+ o nome do Windows quando dois PCs diferentes aparecem no mesmo IP), cada loja tem o
 * cartão do seu servidor, e o cabeçalho e a rede vêm do servidor DO GRUPO, já filtrado. `servidor` (a rede desta máquina, no
 * servidor da loja) só vale quando a empresa tem um servidor só — com mais de um, não dá para saber de qual loja ele é.
 * `nomeDaLoja`: o nome da loja no cartão quando a empresa tem equipamentos em mais de uma.
 */
export function agruparPorPc(
  linhas: any[],
  todos: any[],
  servidor?: { ip?: string | null; maquina?: string | null } | null,
  nomeDaLoja?: (unidadeId: string | null) => string,
): GrupoPc[] {
  const porId = new Map(todos.map((x) => [x.id, x]));
  const grupos = new Map<string, any[]>();
  const ipDoGrupo = new Map<string, string>();
  const pc = (e: any) => {
    if (!(e?.ativo !== false && TEM_PRESENCA.includes(e?.tipo) && e.presenca?.ip)) return null;
    const chave = `pc:${lojaDe(e)}|${e.presenca.ip}`;
    ipDoGrupo.set(chave, String(e.presenca.ip));
    return chave;
  };
  // O servidor de cada loja no seu cartão. Com UM servidor na empresa, tudo o que imprime por servidor vai ao dele (como antes);
  // com vários, a impressora sem estação vai ao servidor da loja dela (a sem loja, ao cartão "sem loja").
  const servidoresDaEmpresa = todos.filter((x) => x.tipo === 'servidor_local' && x.ativo !== false && !ehGogem(x));
  const unicoServidor = servidoresDaEmpresa.length === 1 ? servidoresDaEmpresa[0] : null;
  const chaveDoServidor = (e: any) => `servidor:${unicoServidor ? lojaDe(unicoServidor) : lojaDe(e)}`;
  const pontes: any[] = [];
  const por = (chave: string, e: any) => {
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave)!.push(e);
  };
  for (const e of linhas) {
    let chave: string;
    if (e.ativo === false) chave = 'revogados';
    else if (e.tipo === 'servidor_local' && !ehGogem(e)) chave = chaveDoServidor(e);
    else if (e.tipo === 'impressora') chave = e.estacaoId ? (pc(porId.get(e.estacaoId)) ?? 'sem-sinal') : chaveDoServidor(e);
    else if (TEM_PRESENCA.includes(e.tipo) && !ehGogem(e)) chave = pc(e) ?? 'sem-sinal';
    // A ponte do chat (peça 6): fala com a nuvem, não com o servidor da loja — não tem o IP da rede. Vai para o PC de mesmo
    // NOME do Windows (o da estação, do terminal ou do servidor); sem nome ainda (nunca deu sinal), "Outros aparelhos".
    else if (e.tipo === 'ponte_chat' && nomeDoPc(e.ponte?.maquina)) {
      pontes.push(e);
      continue;
    } else chave = 'outros';
    por(chave, e);
  }
  // A identificação da máquina: na mesma loja e no mesmo IP, dois nomes do Windows diferentes (o roteador deu o IP de um PC a
  // outro dentro da janela da presença) são dois PCs. A impressora segue a estação dela; quem não manda o nome (o navegador do
  // terminal) fica com o PC visto por último.
  const maquinaDe = (x: any) => nomeDoPc(x.presenca?.maquina) || (x.tipo === 'impressora' ? nomeDoPc(porId.get(x.estacaoId)?.presenca?.maquina) : '');
  for (const [chave, itens] of [...grupos]) {
    if (!chave.startsWith('pc:')) continue;
    const nomes = [...new Set(itens.map(maquinaDe).filter(Boolean))];
    if (nomes.length < 2) continue;
    const vistoDe = (m: string) => itens.filter((x) => maquinaDe(x) === m).map((x) => x.presenca?.vistoEm).filter(Boolean).sort().pop() ?? '';
    const recente = [...nomes].sort((a, b) => String(vistoDe(b)).localeCompare(String(vistoDe(a))))[0];
    grupos.delete(chave);
    for (const x of itens) {
      const nova = `${chave}|${maquinaDe(x) || recente}`;
      ipDoGrupo.set(nova, ipDoGrupo.get(chave) ?? '');
      por(nova, x);
    }
  }
  // A rede de cada cartão de servidor: a do servidor DO GRUPO (a saúde que ele manda à nuvem); sem ela, a desta máquina só com um
  // servidor na empresa e um cartão de servidor na tela.
  const cartoesDeServidor = [...grupos.keys()].filter((k) => k.startsWith('servidor:'));
  const redeDoServidor = (itens: any[]) =>
    itens.find((x) => x.tipo === 'servidor_local' && x.ativo && !ehGogem(x) && x.servidor?.rede)?.servidor?.rede ??
    (servidoresDaEmpresa.length <= 1 && cartoesDeServidor.length === 1 ? servidor ?? null : null);
  if (pontes.length) {
    // Os cartões que cada nome do Windows pode ser, COM A LOJA de cada um (EDGE-R1-110, auditoria do Edge, PDF 345cb252,
    // 07/12/2026): o nome se repete entre lojas — os servidores A e B chamados "SERVIDOR" —, e o mapa só pelo nome ficava com o
    // último servidor lido: a ponte da loja A ia para o cartão do servidor da B. Agora a ponte só vai para um cartão da loja DELA
    // (ou sem loja — o servidor sem loja vale para todas; a ponte sem loja, de qualquer uma), o servidor antes do PC, como antes.
    // Com MAIS DE UM candidato, ela aparece sem PC (em "Outros aparelhos"): nunca no PC errado.
    type Candidato = { chave: string; loja: string; servidor: boolean };
    const porNome = new Map<string, Candidato[]>();
    const anotar = (m: string, c: Candidato) => {
      if (!m) return;
      const l = porNome.get(m) ?? [];
      if (!l.some((x) => x.chave === c.chave)) l.push(c);
      porNome.set(m, l);
    };
    for (const [chave, itens] of grupos) {
      if (chave.startsWith('pc:')) anotar(nomeDoPc(itens.map((x) => x.presenca?.maquina).find(Boolean)), { chave, loja: chave.slice(3, chave.indexOf('|')), servidor: false });
      else if (chave.startsWith('servidor:')) anotar(nomeDoPc(redeDoServidor(itens)?.maquina), { chave, loja: chave.slice(9), servidor: true });
    }
    for (const e of pontes) {
      const m = nomeDoPc(e.ponte.maquina);
      const loja = lojaDe(e);
      const candidatos = (porNome.get(m) ?? []).filter((c) => !loja || !c.loja || c.loja === loja);
      const servidores = candidatos.filter((c) => c.servidor);
      const doPc = servidores.length ? servidores : candidatos;
      por(doPc.length === 1 ? doPc[0].chave : doPc.length > 1 ? 'outros' : `maq:${loja}|${m}`, e);
    }
  }
  const mais = (itens: any[]) =>
    itens.map((x) => x.presenca?.vistoEm).filter(Boolean).sort().pop() as string | undefined;
  // O nome da loja no cartão só quando a empresa tem equipamento em mais de uma (com uma loja só, a tela fica como era).
  const variasLojas = !!nomeDaLoja && new Set(todos.filter((x) => x.ativo !== false).map(lojaDe).filter(Boolean)).size > 1;
  const daLojaNoCartao = (unidadeId: string) => (variasLojas ? nomeDaLoja!(unidadeId || null) : '');
  const out: GrupoPc[] = [];
  const servidores = [...grupos.entries()].filter(([k]) => k.startsWith('servidor:'));
  servidores.sort((a, b) => daLojaNoCartao(a[0].slice(9)).localeCompare(daLojaNoCartao(b[0].slice(9))) || a[0].localeCompare(b[0]));
  for (const [chave, itens] of servidores) {
    const rede = redeDoServidor(itens);
    out.push({
      chave,
      titulo: 'Servidor da loja',
      apoio:
        [daLojaNoCartao(chave.slice(9)), rede?.maquina, rede?.ip].filter(Boolean).join(' · ') || 'o servidor local e o que imprime por ele',
      selo: null,
      itens,
    });
  }
  const pcs = [...grupos.entries()].filter(([k]) => k.startsWith('pc:'));
  pcs.sort((a, b) => String(mais(b[1]) ?? '').localeCompare(String(mais(a[1]) ?? '')));
  for (const [chave, itens] of pcs) {
    const ip = ipDoGrupo.get(chave) ?? '';
    const loja = chave.slice(3, chave.indexOf('|'));
    const comPresenca = itens.filter((x) => x.presenca?.vistoEm);
    const maquina = comPresenca.map((x) => x.presenca.maquina).find(Boolean);
    const endereco = comPresenca.map((x) => x.presenca.endereco).find(Boolean);
    const terminais = itens.filter((x) => x.tipo === 'pdv' || x.tipo === 'salao').map((x) => x.nome);
    const visto = mais(itens);
    const agora = !!visto && minutosDesde(visto) < CONECTADO_MIN;
    out.push({
      chave,
      titulo: maquina || terminais[0] || `PC ${ip}`,
      apoio: [daLojaNoCartao(loja), ip, endereco ? `por ${endereco}` : ''].filter(Boolean).join(' · '),
      selo: visto ? { tom: agora ? 'ok' : 'aviso', rotulo: agora ? 'conectado agora' : `visto ${haQuanto(visto)}` } : null,
      itens,
    });
  }
  // O PC que só tem a ponte do chat (nem estação nem terminal do Regem): o cartão leva o nome do Windows que ela manda.
  for (const [chave, itens] of grupos) {
    if (!chave.startsWith('maq:')) continue;
    const visto = itens.map((x) => x.ponte?.vistoEm).filter(Boolean).sort().pop() as string | undefined;
    const viva = itens.some((x) => x.ponte?.viva);
    out.push({
      chave,
      titulo: itens[0].ponte.maquina,
      apoio: [daLojaNoCartao(chave.slice(4, chave.indexOf('|'))), 'só a ponte do chat neste PC (sem estação nem terminal do Regem)'].filter(Boolean).join(' · '),
      selo: visto ? { tom: viva ? 'ok' : 'aviso', rotulo: viva ? 'conectado agora' : `visto ${haQuanto(visto)}` } : null,
      itens,
    });
  }
  const resto: Array<[string, string, string]> = [
    ['sem-sinal', 'Sem sinal agora', 'terminais e estações que não falaram com o servidor nos últimos 10 min (ou nunca)'],
    ['outros', 'Outros aparelhos', 'KDS, ponto, celulares e a ponte do chat que ainda não deu sinal (ou cujo PC tem o nome de outro)'],
    ['revogados', 'Revogados', 'dá para reativar em até 30 dias'],
  ];
  for (const [chave, titulo, apoio] of resto) {
    const itens = grupos.get(chave);
    if (!itens) continue;
    out.push({
      chave,
      titulo,
      apoio,
      selo: chave === 'sem-sinal' ? { tom: 'aviso', rotulo: `${itens.length} para revisar` } : null,
      itens,
    });
  }
  return out;
}

// ───────────── Os filtros "Unidade" e "Setor" pelo ID (EDGE-R1-116, auditoria do Edge, PDF 345cb252, 07/12/2026; V37) ─────────────
// O filtro guardava o NOME: com a leitura dos nomes das unidades falhando, todas as lojas viravam "Unidade fora da lista" — uma
// opção só, que mostrava os terminais de A e de B juntos, sem aviso. Agora a opção é o ID (o nome só rotula), a tela guarda os
// nomes da última leitura boa e diz quando não leu; o ID sem nome se distingue pelo começo dele.

/** O valor da opção "sem unidade" / "sem setor" no filtro (o ID vazio não serve de opção). */
export const SEM_NO_FILTRO = '__sem__';
const comecoDoId = (id: string) => id.slice(0, 8);

/**
 * O nome de uma loja (ou setor) para a tela: o do catálogo; sem ele, "fora da lista" (o catálogo foi lido e ela não está) ou
 * "nome não carregado" (o catálogo nunca foi lido) — os dois com o começo do ID, para duas lojas nunca virarem uma.
 */
export function nomeNoCatalogo(
  id: string | null | undefined,
  catalogo: readonly any[],
  lido: boolean,
  o: { oQue: 'Unidade' | 'Setor'; sem: string },
): string {
  if (!id) return o.sem;
  const nome = catalogo.find((x) => x?.id === id)?.nome;
  if (nome) return String(nome);
  return lido ? `${o.oQue} fora da lista (${comecoDoId(id)})` : `${o.oQue} ${comecoDoId(id)} (nome não carregado)`;
}
export const nomeDaUnidade = (id: string | null | undefined, unidades: readonly any[], lido: boolean) =>
  nomeNoCatalogo(id, unidades, lido, { oQue: 'Unidade', sem: 'Sem unidade' });
export const nomeDoSetorDaLista = (id: string | null | undefined, setores: readonly any[], lido: boolean) =>
  nomeNoCatalogo(id, setores, lido, { oQue: 'Setor', sem: '' });

/** O valor do filtro de um equipamento (o ID; sem ele, `SEM_NO_FILTRO`). */
export const valorNoFiltro = (id: string | null | undefined) => (id ? String(id) : SEM_NO_FILTRO);

/**
 * As opções de um filtro por ID: uma por loja (ou setor) dos equipamentos, rotulada pelo nome, em ordem alfabética.
 * `semOpcaoVazia`: o equipamento sem o campo não vira opção (o setor: "sem setor" não se filtra).
 */
export function opcoesPorId(
  lista: readonly any[],
  campo: (e: any) => string | null | undefined,
  rotulo: (id: string | null) => string,
  semOpcaoVazia = false,
): { v: string; rotulo: string }[] {
  const ids = [...new Set(lista.map((e) => valorNoFiltro(campo(e))))].filter((v) => !(semOpcaoVazia && v === SEM_NO_FILTRO));
  return ids
    .map((v) => ({ v, rotulo: rotulo(v === SEM_NO_FILTRO ? null : v) }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR') || a.v.localeCompare(b.v));
}

/**
 * O aviso de que os nomes não foram lidos (V37: "não li" ≠ vazio), ou `null` com as duas leituras em dia. Com uma leitura boa
 * antes, a tela segue com os nomes dela; sem nenhuma, o lugar do nome mostra o começo do código.
 */
export function avisoDosNomes(s: { erroUnidades: boolean; unidadesLidas: boolean; erroSetores: boolean; setoresLidos: boolean }): string | null {
  const quais = [s.erroUnidades ? 'das unidades' : '', s.erroSetores ? 'dos setores' : ''].filter(Boolean);
  if (!quais.length) return null;
  const nuncaLido = (s.erroUnidades && !s.unidadesLidas) || (s.erroSetores && !s.setoresLidos);
  return `Não foi possível carregar os nomes ${quais.join(' e ')}${
    nuncaLido ? ' — onde falta o nome, aparece o começo do código da loja ou do setor.' : ' — mostrando os da última leitura.'
  }`;
}

// ───────────── A releitura da lista que falha (EDGE-R2-31, auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026; V37) ─────────────
// Editar um equipamento relê a lista; a releitura que falhava trocava a lista inteira pela tela de erro — a pessoa perdia de vista
// o que tinha acabado de salvar. Agora a falha DE PASSAGEM (rede, 408, 429, 5xx) guarda a última lista, que fica só para consulta,
// com o aviso e "Tentar de novo"; a tela de erro inteira só quando ainda não há lista — ou quando o servidor RECUSA (403: perdeu o
// acesso; outro 4xx), que esquece a lista. A mesma régua do `useLeitura` (`falhaDePassagem`, `components/relatorios/leitura.ts`).

/** A falha da leitura é de passagem (guarda a última lista) ou uma recusa do servidor (a lista deixa de valer)? */
export function falhaDePassagemDaLista(e: unknown): boolean {
  const s = Number((e as { status?: unknown } | null)?.status);
  if (!Number.isFinite(s)) return true; // sem status: erro de rede do navegador
  return s === 0 || s === 408 || s === 429 || s >= 500;
}

/** A lista depois de uma releitura que falhou: a mesma (falha de passagem) ou nenhuma (recusa). */
export function listaDepoisDaFalha<T>(lista: T[] | null, e: unknown): T[] | null {
  return falhaDePassagemDaLista(e) ? lista : null;
}

/**
 * O que a parte de cima da tela mostra: `erro` (a tela de erro inteira — ainda não há lista), `carregando`, `desatualizada` (a
 * última lista, só para consulta, com o aviso e "Tentar de novo") ou `ok`.
 */
export function estadoDaListaDeEquipamentos(lista: readonly unknown[] | null, erro: string): 'carregando' | 'erro' | 'desatualizada' | 'ok' {
  if (!lista) return erro ? 'erro' : 'carregando';
  return erro ? 'desatualizada' : 'ok';
}

/** O aviso da lista desatualizada: o motivo da falha e o que a pessoa pode (e não pode) fazer com a lista que ficou. */
export function avisoDaListaDesatualizada(motivo: string): string {
  const m = motivo.trim();
  const comPonto = m && !/[.!?]$/.test(m) ? `${m}.` : m;
  return `Não foi possível atualizar a lista de equipamentos${comPonto ? `: ${comPonto}` : '.'} Mostrando a última leitura, só para consulta — para cadastrar, configurar ou revogar, tente de novo.`;
}

/** "há 6 min", "há 3 h", "há 2 dias" — para a frase do diálogo de revogar. */
export const haQuanto = (iso: string) => `há ${tempoDesde(iso)}`;

/** A coluna "Ligação": a que o equipamento está preso (impressora do caixa, PDV principal, IP…). */
export function ligacaoDe(e: any, todos: any[]): string {
  const nome = (id?: string | null) => todos.find((x) => x.id === id)?.nome;
  switch (e.tipo) {
    case 'pdv':
      if (ehGogem(e)) return 'credencial do totem';
      return e.impressoraPadraoId ? `cupom: ${nome(e.impressoraPadraoId) ?? 'impressora fora da lista'}` : 'sem impressora de cupom';
    case 'salao':
      return e.pdvMainId ? `principal: ${nome(e.pdvMainId) ?? 'PDV fora da lista'}` : 'sem PDV principal';
    case 'terminal_ponto':
      return e.padrao ? 'REP-Software' : '—';
    case 'kds':
      return [
        e.escopo === 'avisos'
          ? 'só avisos'
          : e.escopo === 'entrega'
            ? 'entrega (retirada por senha)'
            : e.escopo === 'despacho'
              ? 'despacho (pedido inteiro)'
              : 'produção',
        e.imprimeAoAvancar ? `imprime ${ETAPAS.find((x) => x.v === (e.imprimeNoStatus ?? 'pronto'))?.rotulo ?? 'ao avançar'}` : '',
        e.proximoKdsId ? `pronto vai para: ${nome(e.proximoKdsId) ?? 'KDS fora da lista'}` : '',
      ].filter(Boolean).join(' · ');
    case 'estacao_impressao': {
      const ligadas = todos.filter((x) => x.tipo === 'impressora' && x.ativo && x.estacaoId === e.id).length;
      return [
        e.estacao?.maquina ? `PC: ${e.estacao.maquina}` : e.pareado ? '' : 'falta parear',
        ligadas ? `${ligadas} ${ligadas === 1 ? 'impressora ligada' : 'impressoras ligadas'}` : 'nenhuma impressora ligada',
        e.estacao?.versao ? `versão ${e.estacao.versao}` : '',
      ].filter(Boolean).join(' · ');
    }
    case 'impressora':
      return [
        e.estacaoId ? `ligada em ${estacaoDe(e.estacaoId, todos)?.nome ?? 'estação fora da lista'}` : '',
        e.conexao === 'local' ? `USB: ${e.dispositivo || '(sem nome)'}` : e.host ? `${e.host}:${e.porta ?? 9100}` : 'sem destino',
        `${e.largura ?? 80} mm`,
        e.fazEtiqueta ? 'etiqueta' : [e.fazCupom ? 'cupom' : '', e.fazProducao ? 'produção' : ''].filter(Boolean).join(' + ') || 'não imprime nada',
        (e.setoresAtendidos?.length ?? 0) > 0 ? `${e.setoresAtendidos.length} ${e.setoresAtendidos.length === 1 ? 'setor' : 'setores'}` : '',
        e.fazProducao && !e.fazEtiqueta && e.formaProducao === 'completo' ? 'pedido completo' : '', // mig 335
      ].filter(Boolean).join(' · ');
    case 'servidor_local':
      return ehGogem(e) ? 'credencial do totem' : 'servidor da loja';
    case 'tela_senhas': {
      // Onde abrir e, se mexeram, os tamanhos desta TV (mig 337).
      const t = e.telaTamanhos ?? {};
      const fora = [['pronto', 'Pronto'], ['preparando', 'Preparando'], ['titulos', 'títulos']]
        .filter(([k]) => t[k] != null && t[k] !== 100)
        .map(([k, rotulo]) => `${rotulo} ${t[k]}%`);
      return [e.pareado ? 'abre em /senhas' : 'falta parear em /senhas', ...fora].join(' · ');
    }
    case 'atendimento':
      return e.pareado ? 'celular · app Regem Atendimento' : 'falta parear no app Regem Atendimento';
    case 'ponte_chat':
      if (!e.pareado) return 'falta parear no programa Regem · Ponte do chat';
      // Na nuvem, o PC de verdade (o nome do Windows que a ponte manda no sinal de vida) e a versão do programa.
      return e.ponte?.maquina
        ? [`PC: ${e.ponte.maquina}`, e.ponte.versao ? `versão ${e.ponte.versao}` : ''].filter(Boolean).join(' · ')
        : 'PC · programa Regem · Ponte do chat';
    default:
      return '—';
  }
}
