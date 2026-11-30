import { createHash } from 'crypto';

// Limite de requisições POR DISPOSITIVO para as rotas da fila de impressão.
//
// O limite global é por IP (120/min). Numa loja com vários caixas na mesma internet, os
// agentes de impressão + o sync + o próprio app dividem esse balde — e a impressão parava
// calada no 429. Trocar a chave do limite para o TOKEN abriria uma brecha: cada token
// inventado ganharia um balde novo. Por isso:
//  • o SyncTokenGuard registra aqui o token que ELE validou no banco;
//  • o CfThrottlerGuard só isenta do limite por IP as rotas de impressão com token JÁ
//    validado (desconhecido continua limitado por IP, como sempre);
//  • esses tokens passam a ter o limite próprio abaixo, por dispositivo.
// Em memória por processo: é proteção de carga, não de segurança (a autenticação continua
// sendo o SyncTokenGuard em toda requisição).

const VALIDADE_MS = 10 * 60 * 1000;
const JANELA_MS = 60 * 1000;
export const LIMITE_POR_MINUTO = 240;

const validados = new Map<string, number>(); // hash do token → validado até
const contagem = new Map<string, { inicio: number; n: number }>();

const hash = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 32);

export function registrarTokenValidado(token: string) {
  validados.set(hash(token), Date.now() + VALIDADE_MS);
  if (validados.size > 50_000) limparVencidos();
}

export function tokenJaValidado(token: string | undefined | null): boolean {
  if (!token) return false;
  const ate = validados.get(hash(String(token)));
  return !!ate && ate > Date.now();
}

// true = dentro do limite. Janela fixa de 1 minuto por dispositivo.
export function dentroDoLimite(equipamentoId: string): boolean {
  const agora = Date.now();
  const c = contagem.get(equipamentoId);
  if (!c || agora - c.inicio >= JANELA_MS) {
    contagem.set(equipamentoId, { inicio: agora, n: 1 });
    if (contagem.size > 50_000) limparVencidos();
    return true;
  }
  c.n++;
  return c.n <= LIMITE_POR_MINUTO;
}

function limparVencidos() {
  const agora = Date.now();
  for (const [k, ate] of validados) if (ate <= agora) validados.delete(k);
  for (const [k, c] of contagem) if (agora - c.inicio >= JANELA_MS) contagem.delete(k);
}

// Rotas cobertas: a fila de impressão consumida pelo agente e pela estação (não as rotas de gestão). `renovar` (IMP-R2-10,
// conferência da rodada 2): o PC renova a reserva antes de cada cupom — no balde do IP da loja, sobraria menos para o resto.
export function rotaDaFilaDeImpressao(url: string | undefined): boolean {
  return /\/impressao\/(pendentes|estacao\/(batida|retidos)|[0-9a-f-]{36}\/(impresso|erro|devolver|interrompido|renovar))(\?|$)/i.test(
    String(url ?? ''),
  );
}

// A caixa de conversas do WhatsApp repassada pelo SERVIDOR DA LOJA (whatsapp/da-loja): cada tela aberta lê a lista a
// cada 8 s e a conversa a cada 4 s — no balde do IP da loja (que o sync e o app dividem) faltaria espaço.
export function rotaDaCaixaDaLoja(url: string | undefined): boolean {
  return /\/whatsapp\/da-loja\//i.test(String(url ?? ''));
}

// A leitura da tela de senhas (mig 337), pela TV pareada: o segredo dela, validado pela `TelaSenhasGuard`.
export function rotaDaTelaDeSenhas(url: string | undefined): boolean {
  return /\/publico\/senhas(\?|$)/i.test(String(url ?? ''));
}

// A ponte do chat do iFood e da 99 (mig 366): o programa no PC da loja pergunta pela fila de saída a cada poucos
// segundos — com o segredo dele já validado pela `PonteChatGuard`, fica no limite por aparelho, fora do balde do IP.
export function rotaDaPonteDoChat(url: string | undefined): boolean {
  return /\/ponte-chat\/(estado|mensagens|saida\/(pegar|[0-9a-f-]{36}\/resultado))(\?|$)/i.test(String(url ?? ''));
}
