import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { BYTES_DO_CORPO } from './recorte-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS (não roda sozinho: o jest pega só `.spec.ts`): o Farol de mentira, dentro do processo do teste. Ele responde com os exemplos do
// contrato que os dois lados guardam, só com os campos trocados, e anota tudo o que o Regem mandar fora do combinado: o cliente engole qualquer erro
// (é o trabalho dele), e sem esta lista um pedido torto passaria por "o Farol não respondeu".

/** A cópia do contrato, byte a byte a de `contratos/recorte-do-caixa.json` do Farol. */
export const CONTRATO: any = JSON.parse(readFileSync(join(__dirname, 'recorte-do-caixa.farol.json'), 'utf8'));
const PORTA = CONTRATO.porta;
/** O endereço e a credencial do teste: nada disto existe. */
export const FAROL_DO_TESTE = { FAROL_ALERTAS_URL: 'http://farol.teste', FAROL_RECORTE_TOKEN: 'fart_credencial_do_teste' } as const;

// ─── A imagem de teste ──────────────────────────────────────────────────────

const parte = (tipo: string, dados: Buffer): Buffer => {
  const corpo = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]);
  const [tamanho, soma] = [Buffer.alloc(4), Buffer.alloc(4)];
  tamanho.writeUInt32BE(dados.length);
  soma.writeUInt32BE(crc32(corpo) >>> 0);
  return Buffer.concat([tamanho, corpo, soma]);
};
type Retangulo = readonly [x: number, y: number, l: number, a: number, cor: readonly [number, number, number]];
/** O balcão desenhado: a parede, o balcão, o caixa e duas pessoas, com a cabeça de cada uma tapada. Nenhuma foto de verdade. */
const BALCAO: readonly Retangulo[] = [
  [0, 0, 1, 1, [222, 214, 200]], [0, 0.06, 1, 0.05, [198, 186, 168]], [0, 0.66, 1, 0.34, [134, 92, 58]], [0, 0.66, 1, 0.03, [170, 124, 84]], [0.08, 0.46, 0.16, 0.2, [44, 52, 62]],
  [0.1, 0.49, 0.12, 0.13, [110, 148, 176]], [0.36, 0.36, 0.14, 0.3, [64, 96, 132]], [0.38, 0.2, 0.1, 0.17, [128, 128, 128]], [0.66, 0.38, 0.14, 0.28, [158, 72, 66]], [0.68, 0.22, 0.1, 0.17, [128, 128, 128]],
];
/** Um PNG de verdade, no tamanho pedido. Sempre os mesmos bytes. */
export function oBalcaoDesenhado(largura = 640, altura = 360): Buffer {
  const linha = largura * 3 + 1;
  const pontos = Buffer.alloc(linha * altura);
  for (const [x, y, l, a, cor] of BALCAO) {
    const [x0, y0, x1, y1] = [x * largura, y * altura, (x + l) * largura, (y + a) * altura].map(Math.round);
    for (let j = y0; j < Math.min(y1, altura); j++) for (let i = x0; i < Math.min(x1, largura); i++) pontos.set(cor, j * linha + 1 + i * 3);
  }
  const cabeca = Buffer.alloc(13);
  cabeca.writeUInt32BE(largura, 0);
  cabeca.writeUInt32BE(altura, 4);
  cabeca.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), parte('IHDR', cabeca), parte('IDAT', deflateSync(pontos)), parte('IEND', Buffer.alloc(0))]);
}
export const marcaDe = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
/** Como o Farol manda a imagem, com o que o teste quiser estragar. */
export const naResposta = (bytes: Buffer, o: Record<string, unknown> = {}) => ({ tipo: 'image/png', largura: 640, altura: 360, marca: marcaDe(bytes), base64: bytes.toString('base64'), ...o });

// ─── O Farol ────────────────────────────────────────────────────────────────

export interface Chamada {
  metodo: string;
  caminho: string;
  corpo: any;
  chave: string | null;
}
interface RecorteDeLa {
  id: string;
  loja: string;
  caixa: string;
  hora: string;
  perguntas: number;
  apagado: boolean;
}
const json = (status: number, corpo: unknown): Response => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': status < 400 ? 'application/json' : 'application/problem+json' } });
export const problema = (status: number, erro: string): Response => json(status, { type: 'about:blank', title: erro, status, erro, mensagem: 'A mensagem do Farol.' });
const UM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class OFarol {
  chamadas: Chamada[] = [];
  /** O que o Regem mandou fora do contrato. Tem de terminar o teste vazia. */
  foraDoContrato: string[] = [];
  private porChave = new Map<string, RecorteDeLa>();
  /** Sem rede: a chamada nem chega. */
  fora = false;
  /** O Farol de antes: nenhuma destas rotas existe. */
  velho = false;
  /** Quantas vezes o Regem pergunta antes de o recorte ficar pronto. Zero: ele já volta pronto no pedido. */
  demora = 1;
  /** O motivo dito na hora do pedido, sem recorte nenhum lá. */
  semRecorte: string | null = null;
  /** O motivo dito depois, quando o programa da loja tentou. */
  falhaDepois: string | null = null;
  relogioS: number | null = 420;
  camera: { nome: string | null; canal: number | null } = { nome: 'Balcão', canal: 2 };
  imagem: unknown = null;
  /** O Farol não confirma que apagou. */
  naoApaga = false;
  /** Responde outra coisa no lugar. Sem resposta, segue como sempre. */
  desvio: ((c: Chamada) => Response | Promise<Response> | undefined) | null = null;
  cameras: any[] = [];
  programa: any = { ...PORTA.respostas.cameras.programa };

  constructor(private readonly agora: () => number) {}
  limpar(): void {
    const novo = new OFarol(this.agora);
    const { agora: _, rede: __, ...resto } = novo as any;
    Object.assign(this, resto);
  }

  /** Quantos recortes existem lá agora: o que o Regem ainda não mandou apagar. */
  guardados = (): number => [...this.porChave.values()].filter((r) => !r.apagado).length;
  pedidos = (metodo = 'POST'): Chamada[] => this.chamadas.filter((c) => c.metodo === metodo && c.caminho.startsWith('/v1/integracao/recortes'));

  readonly rede = async (url: string | URL | Request, o: RequestInit = {}): Promise<Response> => {
    const u = new URL(String(url));
    const cabecas = new Headers(o.headers as HeadersInit);
    const c: Chamada = { metodo: o.method ?? 'GET', caminho: u.pathname + u.search, corpo: o.body ? JSON.parse(String(o.body)) : null, chave: cabecas.get('Idempotency-Key') };
    this.chamadas.push(c);
    this.conferir(c, u, cabecas, o);
    if (this.fora) throw new TypeError('fetch failed');
    if (this.velho) return problema(404, 'rota_nao_encontrada');
    const outra = await this.desvio?.(c);
    return outra ?? this.responder(c, u);
  };

  /** O pedido contra o contrato: o endereço, o método, os campos e a credencial. */
  private conferir(c: Chamada, u: URL, cabecas: Headers, o: RequestInit): void {
    const reclama = (oque: string) => this.foraDoContrato.push(`${c.metodo} ${c.caminho}: ${oque}`);
    if (u.origin !== FAROL_DO_TESTE.FAROL_ALERTAS_URL) reclama('outro endereço');
    if (cabecas.get('Authorization') !== `Bearer ${FAROL_DO_TESTE.FAROL_RECORTE_TOKEN}`) reclama('a credencial');
    if (o.redirect !== 'manual' || !o.signal) reclama('sem prazo, ou seguindo para outro endereço');
    const formas = [PORTA.pedir, PORTA.buscar, PORTA.apagar, PORTA.cameras].map((p: { metodo: string; caminho: string }) => ({ metodo: p.metodo, caminho: new RegExp(`^${p.caminho.replace(/[?]/g, '\\?').replace(/\{id\}|\{loja\}/g, UM_UUID.source.slice(1, -1))}$`) }));
    if (!formas.some((f) => f.metodo === c.metodo && f.caminho.test(c.caminho))) reclama('não é nenhuma das quatro rotas');
    if (c.metodo !== 'POST') {
      if (c.corpo !== null || c.chave !== null) reclama('corpo ou chave onde não tem');
      return;
    }
    if (JSON.stringify(Object.keys(c.corpo ?? {})) !== JSON.stringify(Object.keys(PORTA.pedir.corpo))) reclama(`os campos ${Object.keys(c.corpo ?? {}).join(', ')}`);
    if (!UM_UUID.test(c.corpo?.loja_regem_id) || typeof c.corpo?.caixa !== 'string' || !c.corpo.caixa || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(c.corpo?.hora)) reclama('o valor de um campo');
    if (!c.chave || !/^[\x21-\x7e]{1,255}$/.test(c.chave)) reclama('a chave do pedido');
  }

  private responder(c: Chamada, u: URL): Response {
    if (u.pathname === PORTA.cameras.caminho.split('?')[0]) return json(200, { agora: new Date(this.agora()).toISOString(), programa: this.programa, cameras: this.cameras });
    if (c.metodo === 'POST') {
      const ja = this.porChave.get(c.chave!);
      if (ja) return ja.caixa === c.corpo.caixa && ja.hora === c.corpo.hora ? json(200, this.comoEsta(ja)) : problema(422, 'chave_reutilizada');
      if (this.semRecorte) {
        const nao = PORTA.respostas.sem_recorte.recorte;
        return json(200, { recorte: { ...nao, motivo: this.semRecorte, frase: (CONTRATO.motivos as Record<string, string>)[this.semRecorte] ?? 'Outra frase.', caixa: c.corpo.caixa, hora: c.corpo.hora } });
      }
      const r: RecorteDeLa = { id: randomUUID(), loja: c.corpo.loja_regem_id, caixa: c.corpo.caixa, hora: c.corpo.hora, perguntas: 0, apagado: false };
      this.porChave.set(c.chave!, r);
      return json(202, this.comoEsta(r));
    }
    const r = [...this.porChave.values()].find((x) => u.pathname.endsWith(x.id) && x.loja === u.searchParams.get('loja_regem_id') && !x.apagado);
    if (!r) return problema(404, 'nao_encontrado');
    if (c.metodo === 'DELETE') {
      if (this.naoApaga) return problema(503, 'indisponivel');
      r.apagado = true;
      return json(200, { recorte: { ...PORTA.respostas.apagado.recorte, id: r.id, apagado_em: new Date(this.agora()).toISOString() } });
    }
    r.perguntas++;
    return json(200, this.comoEsta(r));
  }

  private comoEsta(r: RecorteDeLa): unknown {
    const delas = { id: r.id, caixa: r.caixa, hora: r.hora, camera: this.camera.nome, canal: this.camera.canal };
    if (r.perguntas < this.demora) return { recorte: { ...PORTA.respostas.pedido.recorte, ...delas } };
    const relogio = this.relogioS === null ? null : { adiantado_s: this.relogioS, medido_em: new Date(this.agora()).toISOString() };
    if (this.falhaDepois) return { recorte: { ...PORTA.respostas.sem_recorte.recorte, ...delas, motivo: this.falhaDepois, relogio, areas_marcadas: undefined } };
    return { recorte: { ...PORTA.respostas.pronto.recorte, ...delas, instante: new Date(Date.parse(r.hora) + 1000).toISOString(), relogio, imagem: this.imagem ?? naResposta(oBalcaoDesenhado()) } };
  }
}

/** Uma câmera como o Farol a descreve: a do contrato, com o que o teste trocar. */
export const umaCamera = (o: Record<string, unknown> = {}): any => ({ ...PORTA.respostas.cameras.cameras[0], id: randomUUID(), caixas: ['Caixa 2'], ...o });
/** Uma resposta do tamanho que quebra: só cabeça, o resto é enchimento. */
export const grandeDemais = (): Response => new Response(Buffer.alloc(BYTES_DO_CORPO + 1, 0x20), { status: 200, headers: { 'Content-Type': 'application/json' } });
