import { cnpjLimpo } from '../../common/cnpj';
import { dataNoFuso, somarDias } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';

// AS NOTAS DE COMPRA PELA SEFAZ — as regras puras (fase N1; protótipo `mockups/regem-notas-de-compra-sefaz.html`, NS-1 a NS-13,
// todas na opção A; mig 612). Nada aqui fala com a rede nem com o banco: os prazos, a espera da fila, o teto da busca pela chave,
// a leitura do código da SEFAZ e as frases que a tela mostra.
//
// Fontes (lidas em 22 e 23/12/2026):
//   • NT 2014.002 v1.40 (Distribuição de DF-e de interesse dos atores da NF-e, produção desde 08/07/2026), §3.11: a fila pelo
//     `ultNSU`, o cStat 137 ("nenhum documento localizado") e o `ultNSU = maxNSU` pedem 1 hora de espera; o 656 ("consumo
//     indevido") bloqueia o CNPJ por 1 hora e consultar de novo durante o bloqueio recomeça a hora; o limite de 20 consultas
//     por hora pela chave (`consChNFe`) e pelo NSU (`consNSU`); os documentos ficam 90 dias no Ambiente Nacional.
//   • NT 2020.001 v1.50 (Manifestação do Destinatário): os 4 eventos (210200, 210210, 210220, 210240), o `cOrgao` 91 (Ambiente
//     Nacional), o `descEvento` sem acento, a justificativa (15 a 255) só na Operação não Realizada, o 135 como "registrado e
//     vinculado". O protótipo cita a v1.60 (23/04/2026), que NÃO foi lida aqui: os pontos que mudam com ela levam [confirmar].
//   • Ajuste SINIEF 07/05, cláusula 15ª-C, com o Ajuste SINIEF 14/26 (DOU 09/04/2026, efeitos desde 01/06/2026): a resposta em
//     90 dias — pelo protótipo (BR-2 e BR-3). [confirmar] se os 90 dias contam da emissão ou da autorização: contamos da
//     EMISSÃO, que é o lado mais cedo (o último dia seguro nunca passa do prazo de verdade).

/** O evento de cada resposta à SEFAZ (NT 2020.001, leiaute do evento). */
export const EVENTO = {
  ciencia: '210210',
  confirmacao: '210200',
  desconhecimento: '210220',
  nao_realizada: '210240',
} as const;
export type TipoDeResposta = keyof typeof EVENTO;
export const RESPOSTAS_COM_PIN = ['confirmacao', 'desconhecimento', 'nao_realizada'] as const;
export type RespostaComPin = (typeof RESPOSTAS_COM_PIN)[number];
/**
 * O que o diálogo da nota manda (fase N2): as três respostas e a Ciência desta nota, a que o presidente registra na mão (com o
 * PIN) quando a automática não está autorizada ou não saiu.
 */
export const RESPOSTAS_DA_TELA = ['ciencia', ...RESPOSTAS_COM_PIN] as const;

/** O `descEvento` de cada um: o valor é FIXO no schema, sem acento (NT 2020.001, leiaute do `detEvento`). */
export const DESC_DO_EVENTO: Record<string, string> = {
  '210200': 'Confirmacao da Operacao',
  '210210': 'Ciencia da Operacao',
  '210220': 'Desconhecimento da Operacao',
  '210240': 'Operacao nao Realizada',
};

/** O nome de cada resposta em português de quem usa. */
export const NOME_DA_RESPOSTA: Record<TipoDeResposta, string> = {
  ciencia: 'Ciência da operação',
  confirmacao: 'Confirmação da operação',
  desconhecimento: 'Desconhecimento da operação',
  nao_realizada: 'Operação não realizada',
};

export const tipoDoEvento = (tp: string): TipoDeResposta | null =>
  (Object.keys(EVENTO) as TipoDeResposta[]).find((k) => EVENTO[k] === tp) ?? null;

/** O órgão do evento de manifestação: 91 = Ambiente Nacional (NT 2020.001). */
export const ORGAO_DO_AMBIENTE_NACIONAL = '91';

/** O cancelamento da nota pelo emitente (o comum e o por substituição) — chega pela fila sem resposta nossa. */
export const EVENTOS_DE_CANCELAMENTO = new Set(['110111', '110112']);

// ── A fila ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O NSU tem 15 dígitos; o primeiro pedido parte do zero. */
export const NSU_ZERO = '000000000000000';
export const nsuValido = (s: unknown): s is string => typeof s === 'string' && /^\d{15}$/.test(s);
/** Compara dois NSU (15 dígitos, com os zeros à esquerda): a ordem do texto é a ordem do número. */
export const nsuMaior = (a: string, b: string): boolean => a > b;

/** A espera de 1 hora da NT, com 5 minutos de folga (o relógio da SEFAZ e o nosso não batem ao segundo). */
export const ESPERA_DA_FILA_MS = 65 * 60_000;
/** A SEFAZ não respondeu (rede, tempo): uma consulta que não chegou não conta para o consumo — tenta de novo antes da hora. */
export const ESPERA_SEM_RESPOSTA_MS = 15 * 60_000;
/** Páginas seguidas numa volta (até 50 documentos cada): o resto fica para a volta seguinte, sem esperar a hora. */
export const PAGINAS_POR_VOLTA = 10;
/** A vez da fila vence sozinha se o processo cair no meio (V151): ninguém fica preso a ela. */
export const VEZ_DA_FILA_MS = 5 * 60_000;

export type DesfechoDaBusca =
  | 'continua' // vieram documentos e há mais (ultNSU < maxNSU): a página seguinte vem na hora
  | 'em_dia' // vieram documentos e acabou (ultNSU = maxNSU): espera 1 hora
  | 'nada_novo' // 137: espera 1 hora
  | 'bloqueado' // 656: o CNPJ está bloqueado por 1 hora — nenhuma consulta antes disso
  | 'rejeitado' // outro código da SEFAZ: espera 1 hora, com o motivo anotado
  | 'sem_resposta' // a SEFAZ não respondeu
  | 'recusou_a_chamada' // a SEFAZ recusou a chamada (SOAP Fault, HTTP de erro, resposta ilegível)
  | 'certificado_invalido'; // o certificado não serve (vencido, de outra empresa, não abre) — nada foi enviado

/** O desfecho de uma resposta da distribuição pelo cStat e pelos NSU (NT 2014.002, §3.11 e a tabela de códigos). */
export function desfechoDoRetorno(r: { cStat: string; ultNSU: string | null; maxNSU: string | null }): DesfechoDaBusca {
  if (r.cStat === '137') return 'nada_novo';
  if (r.cStat === '656') return 'bloqueado';
  if (r.cStat !== '138') return 'rejeitado';
  if (!nsuValido(r.ultNSU) || !nsuValido(r.maxNSU)) return 'rejeitado';
  return nsuMaior(r.maxNSU, r.ultNSU) ? 'continua' : 'em_dia';
}

/** Quando a fila pode buscar de novo, pelo desfecho. `null` = agora (a página seguinte). */
export function proximaBuscaDepois(desfecho: DesfechoDaBusca, agora: Date): Date | null {
  if (desfecho === 'continua') return null;
  if (desfecho === 'sem_resposta') return new Date(agora.getTime() + ESPERA_SEM_RESPOSTA_MS);
  return new Date(agora.getTime() + ESPERA_DA_FILA_MS);
}

// ── A busca pela chave (NS-10) ──────────────────────────────────────────────────────────────────────────────────────────────

/** O limite da SEFAZ para a consulta pela chave: 20 por hora por CNPJ (NT 2014.002, §3.11.4.2). */
export const CONSULTAS_PELA_CHAVE_POR_HORA = 20;

/** A chave de acesso: 44 posições. Com o CNPJ de letras, a do emitente pode ter letras (NT 2026.004 [confirmar]). */
export const chaveValida = (chave: unknown): chave is string => typeof chave === 'string' && /^[0-9A-Z]{44}$/.test(chave);
/** O evento só sai para a chave de 44 DÍGITOS: o leiaute do `Id` do evento com letras ainda não foi conferido — fail-closed. */
export const chaveSoDeDigitos = (chave: string): boolean => /^\d{44}$/.test(chave);
/** A chave como a pessoa digita ou a câmera lê: sem espaço nem pontuação, em maiúscula. */
export const chaveLimpa = (bruto: unknown): string => cnpjLimpo(bruto);
/** O CNPJ do emitente que a chave traz (posições 7 a 20 — MOC, leiaute da chave de acesso). */
export const cnpjDoEmitenteNaChave = (chave: string): string => chave.slice(6, 20);
/** O modelo do documento na chave (posições 21 e 22): a distribuição só entrega a NF-e, modelo 55. */
export const modeloNaChave = (chave: string): string => chave.slice(20, 22);

// ── Os prazos (NS-7) ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A resposta em 90 dias (Ajuste SINIEF 07/05, cl. 15ª-C, com o 14/26) e o último dia seguro 5 dias antes (NS-7). */
export const PRAZO_DA_RESPOSTA_DIAS = 90;
export const FOLGA_DO_ULTIMO_DIA_SEGURO = 5;

/** As duas datas da nota, no fuso da operação: o prazo da lei e o último dia seguro. */
export function datasDoPrazo(emitidaEm: Date): { prazo: string; ultimoDiaSeguro: string } {
  const prazo = somarDias(dataNoFuso(emitidaEm), PRAZO_DA_RESPOSTA_DIAS);
  return { prazo, ultimoDiaSeguro: somarDias(prazo, -FOLGA_DO_ULTIMO_DIA_SEGURO) };
}

/**
 * A Ciência: 10 dias da autorização pela NT 2020.001 v1.50 (§ prazos). [confirmar] na v1.60. A automática para 1 dia antes —
 * passou disso, só a resposta final (com o PIN) traz a nota inteira.
 */
export const PRAZO_DA_CIENCIA_DIAS = 10;
export const FOLGA_DA_CIENCIA_DIAS = 1;
export function cienciaNoPrazo(autorizadaEm: Date | null, agora: Date): boolean {
  if (!autorizadaEm || Number.isNaN(autorizadaEm.getTime())) return false;
  const limite = autorizadaEm.getTime() + (PRAZO_DA_CIENCIA_DIAS - FOLGA_DA_CIENCIA_DIAS) * 86_400_000;
  return agora.getTime() < limite;
}

/** A justificativa da Operação não Realizada: 15 a 255 letras, numa linha (NT 2020.001, `xJust`). */
export function justificativaValida(t: unknown): t is string {
  if (typeof t !== 'string') return false;
  const s = t.trim();
  return s.length >= 15 && s.length <= 255 && !/[\r\n\t]/.test(s);
}

// ── O evento ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SituacaoDoEvento = 'registrada' | 'ja_registrada' | 'rejeitada';

/**
 * O que a SEFAZ disse do evento (NT 2020.001, tabela de códigos): 135 = registrado e vinculado à nota. 573 = "duplicidade de
 * evento": o MESMO evento (chave, tipo e sequência) já foi registrado — a tentativa anterior chegou e a resposta se perdeu.
 * 136 ("registrado, mas não vinculado") não serve: a resposta não pegou na nota.
 */
export function situacaoDoEvento(cStat: string): SituacaoDoEvento {
  if (cStat === '135') return 'registrada';
  if (cStat === '573') return 'ja_registrada';
  return 'rejeitada';
}

// ── A ligação (D-AG-47) ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A busca só roda com `NOTAS_SEFAZ=1` no ambiente do processo — nasce desligada; quem liga é o dono. */
export function notasSefazLigada(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.NOTAS_SEFAZ ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'sim';
}

/**
 * As notas de compra pela SEFAZ EXISTEM neste ambiente: só na nuvem (NS-12 — o servidor da loja não fala com a SEFAZ por aqui) e
 * só com `NOTAS_SEFAZ=1`. A régua ÚNICA da rotina, da tela (sem ela a aba do Estoque nem aparece — `GET /notas-compra/disponivel`
 * e o `disponivel` da situação) e das portas que falam com a SEFAZ: ligar a busca, autorizar a Ciência, responder, confirmar em
 * lote e buscar pela chave recusam com 409 (`NOTAS_INDISPONIVEIS`). Ler o que já foi guardado e desligar continuam valendo.
 */
export function notasSefazDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  return !ehServidorLocal() && notasSefazLigada(env);
}

/**
 * O ambiente da SEFAZ: produção (1) — a nota do fornecedor só existe lá. `NOTAS_SEFAZ_AMBIENTE=2` (homologação) é para um
 * servidor de teste da DMS; o ambiente da emissão do cupom (`fiscal_config.ambiente`) não decide nada aqui.
 */
export function ambienteDasNotas(env: NodeJS.ProcessEnv = process.env): '1' | '2' {
  return String(env.NOTAS_SEFAZ_AMBIENTE ?? '').trim() === '2' ? '2' : '1';
}

// ── As frases ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A frase da última busca, em português de dono de loja (sem código técnico). */
export function fraseDaBusca(desfecho: string | null, motivo: string | null): string | null {
  if (!desfecho) return null;
  switch (desfecho) {
    case 'continua':
      return 'Buscando as notas na SEFAZ.';
    case 'em_dia':
    case 'nada_novo':
      return 'Em dia com a SEFAZ.';
    case 'bloqueado':
      return 'A SEFAZ pediu uma pausa de 1 hora neste CNPJ. Se outro programa (o do contador) também busca as notas, combine um só.';
    case 'sem_resposta':
      return 'A SEFAZ não respondeu. O Regem tenta de novo sozinho.';
    case 'certificado_invalido':
      return motivo ?? 'O certificado digital não serve para buscar as notas.';
    case 'recusou_a_chamada':
      return 'A SEFAZ recusou a busca. O Regem tenta de novo daqui a 1 hora.';
    default:
      return motivo ? `A SEFAZ não aceitou a busca: ${motivo}` : 'A SEFAZ não aceitou a busca.';
  }
}

/** O que a consulta pela chave achou, em português (NT 2014.002, tabela de códigos do `consChNFe`). */
export function fraseDaConsultaPelaChave(cStat: string, motivo: string | null): string {
  switch (cStat) {
    case '138':
      return 'Nota encontrada.';
    case '137':
      return 'A SEFAZ não achou esta nota para o CNPJ da loja.';
    case '640':
      return 'A loja não pode consultar esta nota na SEFAZ (ela não é a destinatária).';
    case '632':
      return 'A nota passou do prazo e não está mais disponível na SEFAZ.';
    case '653':
      return 'A nota foi cancelada pelo fornecedor.';
    case '654':
      return 'A nota foi denegada pela SEFAZ.';
    case '656':
      return 'A SEFAZ pediu uma pausa de 1 hora neste CNPJ.';
    default:
      return motivo ? `A SEFAZ não aceitou a consulta: ${motivo}` : 'A SEFAZ não aceitou a consulta.';
  }
}

// ── O que a loja diz da nota (fase N3) ───────────────────────────────────────────────────────────────────────────────────────

/** "Chegou, contei errado", "Não chegou" (a nota que cobra a mais, NS-5) ou "Conheço" (o fornecedor fora do cadastro, NS-8). */
export type RespostaAnotada = 'chegou' | 'faltou' | 'conheco';
/** A anotação na nota (`nota_compra.anotacao`, mig 612): a última vale; fica no Regem, nada vai à SEFAZ. */
export interface AnotacaoDaNota {
  resposta: RespostaAnotada;
  por: string;
  porNome: string | null;
  nivel: string;
  /** O instante, em UTC (ISO). */
  em: string;
}

// ── O Mister (fase N3) ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Uma nota que ainda pede resposta, como o Mister a recebe (`NotasCompraService.paraOMister`) para os avisos e para as respostas
 * pela conversa. Os textos (o fornecedor, as faltas) são DADO de fora — quem monta a mensagem limpa e corta.
 */
export interface NotaParaOMister {
  id: string;
  tenantId: string;
  unidadeId: string;
  loja: string;
  /** O fuso da loja (`unidade.timezone`): o dia do aviso é o dela. */
  fuso: string | null;
  numero: string | null;
  fornecedor: string;
  valor: number | null;
  /** O prazo da lei e o último dia seguro (AAAA-MM-DD); null quando a nota não tem a data para o prazo. */
  prazo: string | null;
  ultimoDiaSeguro: string | null;
  /** A versão da nota (a mesma que a tela manda na confirmação em lote, V141). */
  versao: string;
  situacao: 'casou' | 'diferenca' | 'sem_pedido' | 'desconhecido' | null;
  /** Pronta para a confirmação em lote, pela MESMA régua da lista (o casamento pronto e nada que impeça a resposta). */
  pronta: boolean;
  /** As diferenças que o gerente responde (a nota cobra mais do que o recebimento conferiu, ou o que voltou inteiro): sem valor. */
  faltas: string[];
  /** O que a loja já disse desta nota, pela gaveta ou pelo Mister. */
  anotacao: AnotacaoDaNota | null;
  /** O recado do fornecedor na nota pede para confirmar por fora (link, e-mail, "confirme"): só a marca, o recado não vai adiante. */
  recadoPedeConfirmar: boolean;
}

/** As notas das empresas lidas agora, e as empresas que NÃO deu para ler (V37: "não li" nunca vira "nenhuma nota"). */
export interface NotasParaOMister {
  notas: NotaParaOMister[];
  naoLidas: string[];
}

const RECADO_QUE_PEDE =
  /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|br|io|app|xyz|info|site|online|link|me|co)\b|e-?mail|\blink\b|confirm|clique|acesse|manifest/i;

/** O recado do fornecedor pede para confirmar ou responder por fora do Regem? (Só detecta — o recado é dado, nunca instrução.) */
export function recadoPedeConfirmar(recado: string | null | undefined): boolean {
  return !!recado && RECADO_QUE_PEDE.test(String(recado));
}
