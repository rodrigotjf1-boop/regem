import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from 'crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import { horaNoFuso, somarDias } from '../../../common/data';
import { chaveTelefone } from '../../../common/telefone-chave';
import { reaisDe } from '../quadro/quadro.comum';
import type { NivelDoMister } from '../mister-agente.regras';

// O APLICATIVO DO MISTER (App F1; `docs/plano-app-mister.md`) — as contas puras: o número, o código, a chave do celular, os ajustes
// e as frases da tela inicial. Quem lê e grava são os serviços desta pasta.

export const CODIGO_VALE_MIN = 10;
export const DE_NOVO_EM_S = 60;
export const TENTATIVAS_POR_CODIGO = 3;
/** Quantos códigos um número pode pedir. O teto vale igual para o número que ninguém usa: a resposta não diz quem é cliente. */
export const CODIGOS_POR_HORA = 5;
export const CODIGOS_POR_DIA = 10;
export const DESAFIO_VALE_S = 120;
/** Sem abrir o aplicativo por este tempo, a pessoa prova de novo que tem o número. */
export const DIAS_SEM_ABRIR = 60;
/** Ao entrar no sexto celular, o que está há mais tempo sem uso sai. */
export const CELULARES_POR_PESSOA = 5;
/** Sobe quando o texto do aceite muda: a pessoa lê e aceita de novo. */
export const VERSAO_DO_ACEITE = '1';
export const POLITICA = 'https://app.dmsregem.com/privacidade';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O que a pessoa manda ao Mister pelo link da entrada. Não é pergunta: é a mensagem que traz o código. */
export const FRASE_DA_ENTRADA = 'Quero entrar no app do Mister';

export const NOME_DO_NIVEL: Record<NivelDoMister, string> = { presidente: 'Presidente', gerente: 'Gerente' };

/** Toda recusa do aplicativo: a frase para a pessoa e o `code` que o aplicativo decide. */
export const recusa = (status: HttpStatus, message: string, code: string, mais: Record<string, unknown> = {}): HttpException =>
  new HttpException({ statusCode: status, message, code, ...mais }, status);

export const TEXTOS_DO_APP = {
  foraDoAr: 'O Mister no celular está fora do ar agora. Ele continua atendendo no WhatsApp.',
  pediuDemais: 'Você pediu códigos demais. Espere uma hora e tente de novo.',
  numero: 'Confira o número: é o do celular, com o DDD.',
  codigoErrado: (restam: number) => `Código errado. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`,
  codigoVencido: 'Este código não vale mais. Peça outro.',
  aparelho: 'Não consegui preparar este celular. Atualize o aplicativo e tente de novo.',
  desligado: 'Este celular foi desligado do Mister. Entre de novo com o seu número.',
  precisaDoCodigo: `Faz mais de ${DIAS_SEM_ABRIR} dias que você não abre o aplicativo. Confirme o seu número de novo.`,
  assinatura: 'Não consegui confirmar este celular. Tente de novo.',
  semApp: 'O Mister no celular não está ativo na sua empresa.',
  semAcesso: 'O Mister fala com o presidente e com os gerentes. O seu acesso mudou: fale com o presidente da empresa.',
  faltaOAceite: 'Antes de conversar, leia e aceite como o Mister usa a inteligência artificial.',
  /** No WhatsApp. */
  codigo: (codigo: string) => `*${codigo}* é o código para entrar no aplicativo do Mister. Ele vale por ${CODIGO_VALE_MIN} minutos. Não passe a ninguém, nem a quem disser que é do suporte.`,
  semPedido: 'Para entrar no aplicativo do Mister, abra o aplicativo, escreva o número deste celular e toque em "Receber o código". Eu mando o código aqui.',
} as const;

// ───────────────────────────── o número e o código ─────────────────────────────

/** O número como a entrada o guarda (com DDD e o nono dígito, sem o 55), ou null quando não é de um celular do Brasil. */
export function numeroDoCelular(dito: unknown): string | null {
  if (typeof dito !== 'string' || dito.length > 30) return null;
  const k = chaveTelefone(dito);
  return k && /^[1-9][1-9]9[0-9]{8}$/.test(k) ? k : null;
}

export const ehAFraseDaEntrada = (texto: unknown): boolean =>
  String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim() === FRASE_DA_ENTRADA.toLowerCase();

/** O que fica no banco: o código com o id do pedido e o segredo do servidor. Sem o segredo, um milhão de códigos se testa num instante. */
export const resumoDoCodigo = (pedido: string, codigo: string, segredo = process.env.JWT_SECRET ?? ''): string =>
  createHmac('sha256', `app-mister:${segredo}`).update(`${pedido.toLowerCase()}:${codigo}`).digest('hex');

export const resumoDoDesafio = (desafio: string): string => createHash('sha256').update(desafio).digest('hex');

export function mesmoResumo(a: string | null | undefined, b: string): boolean {
  const x = Buffer.from(String(a ?? ''), 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

// ───────────────────────────── a chave do celular ─────────────────────────────

/** A chave pública (SPKI, em base64) só se for uma curva P-256 inteira; devolve na forma que se guarda. */
export function chaveDoCelular(dita: unknown): string | null {
  if (typeof dita !== 'string' || dita.length < 80 || dita.length > 400) return null;
  const limpa = dita.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(limpa)) return null;
  try {
    const k = createPublicKey({ key: Buffer.from(limpa, 'base64'), format: 'der', type: 'spki' });
    if (k.asymmetricKeyType !== 'ec' || k.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    return (k.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
  } catch {
    return null;
  }
}

export const oQueOCelularAssina = (aparelhoId: string, desafio: string): string => `regem-mister-app:${aparelhoId}:${desafio}`;

export function assinaturaVale(chavePublica: string, aparelhoId: string, desafio: string, assinatura: string): boolean {
  try {
    const k = createPublicKey({ key: Buffer.from(chavePublica, 'base64'), format: 'der', type: 'spki' });
    return verify('sha256', Buffer.from(oQueOCelularAssina(aparelhoId, desafio), 'utf8'), k, Buffer.from(assinatura, 'base64'));
  } catch {
    return false;
  }
}

export interface CelularDito {
  nome: string;
  sistema: 'android' | 'ios';
  versao: string | null;
}

export function lerCelular(dito: unknown): CelularDito | null {
  const d = (dito && typeof dito === 'object' ? dito : {}) as Record<string, unknown>;
  if (d.sistema !== 'android' && d.sistema !== 'ios') return null;
  const nome = typeof d.nome === 'string' ? d.nome.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  const versao = typeof d.versao === 'string' && /^[0-9A-Za-z.+-]{1,20}$/.test(d.versao) ? d.versao : null;
  return { nome: nome || (d.sistema === 'ios' ? 'iPhone' : 'Celular Android'), sistema: d.sistema, versao };
}

// ───────────────────────────── os ajustes ─────────────────────────────

export const TEMAS = ['celular', 'claro', 'escuro'] as const;
export const LETRAS = ['normal', 'grande', 'maior'] as const;
export interface AjustesDoApp {
  lojaAoAbrir: string | null;
  favoritas: string[];
  tema: (typeof TEMAS)[number];
  letra: (typeof LETRAS)[number];
}
const FAVORITAS_MAX = 20;

/** Os ajustes como estão gravados, com o que não vale mais (a loja que saiu, o valor desconhecido) no padrão. */
export function ajustesDe(gravado: unknown, lojas: readonly string[], podeTodas: boolean): AjustesDoApp {
  const g = (gravado && typeof gravado === 'object' ? gravado : {}) as Record<string, unknown>;
  const abre = g.lojaAoAbrir;
  return {
    lojaAoAbrir: abre === 'todas' ? (podeTodas ? 'todas' : null) : typeof abre === 'string' && lojas.includes(abre) ? abre : null,
    favoritas: Array.isArray(g.favoritas) ? [...new Set(g.favoritas.filter((l): l is string => typeof l === 'string' && lojas.includes(l)))].slice(0, FAVORITAS_MAX) : [],
    tema: TEMAS.includes(g.tema as any) ? (g.tema as AjustesDoApp['tema']) : 'celular',
    letra: LETRAS.includes(g.letra as any) ? (g.letra as AjustesDoApp['letra']) : 'normal',
  };
}

/** Só o que mudou, campo a campo. O campo desconhecido ou com valor errado recusa o pedido inteiro. */
export function lerMudancaDosAjustes(dto: unknown, lojas: readonly string[], podeTodas: boolean): Partial<AjustesDoApp> {
  const nao = (): never => { throw recusa(HttpStatus.BAD_REQUEST, 'Não entendi este ajuste. Atualize o aplicativo.', 'AJUSTE'); };
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) return nao();
  const fora: Partial<AjustesDoApp> = {};
  for (const [k, v] of Object.entries(dto)) {
    if (k === 'lojaAoAbrir' && (v === null || (v === 'todas' && podeTodas) || (typeof v === 'string' && lojas.includes(v)))) fora.lojaAoAbrir = v as string | null;
    else if (k === 'favoritas' && Array.isArray(v) && v.length <= FAVORITAS_MAX && v.every((l) => typeof l === 'string' && lojas.includes(l))) fora.favoritas = [...new Set(v as string[])];
    else if (k === 'tema' && TEMAS.includes(v as any)) fora.tema = v as AjustesDoApp['tema'];
    else if (k === 'letra' && LETRAS.includes(v as any)) fora.letra = v as AjustesDoApp['letra'];
    else nao();
  }
  return fora;
}

// ───────────────────────────── a tela inicial ─────────────────────────────

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaDaSemana = (iso: string): number => new Date(`${iso}T12:00:00Z`).getUTCDay();
/** "sábado passado", "quarta passada". */
export const aMesmaNoitePassada = (iso: string): string => {
  const d = diaDaSemana(iso);
  return `${DIAS[d]} ${d === 0 || d === 6 ? 'passado' : 'passada'}`;
};
/** "22h", "22h15". */
export const horaFalada = (d: Date): string => horaNoFuso(d).replace(':', 'h').replace(/h00$/, 'h');

/** O trecho de hoje e o mesmo trecho da semana passada, no relógio da loja (`viradaH` = 6 em quem fecha de madrugada). */
export function trechosAteAgora(hoje: string, diaDoRelogio: string, hora: string, viradaH: number): { agora: { de: string; ate: string }; antes: { de: string; ate: string } } {
  const comeca = `${String(viradaH).padStart(2, '0')}:00:00`;
  const t = (dias: number) => ({ de: `${somarDias(hoje, dias)} ${comeca}`, ate: `${somarDias(diaDoRelogio, dias)} ${hora}:59` });
  return { agora: t(0), antes: t(-7) };
}

export interface VendasAteAgora {
  situacao: 'ok' | 'sem_dado' | 'sem_valores' | 'erro';
  frase: string;
  ateAsHoras: string | null;
  vendas: number | null;
  centavos: number | null;
  comparacao: { rotulo: string; centavos: number; vendas: number; diferencaCentavos: number } | null;
}

const pedidos = (n: number): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'pedido' : 'pedidos'}`;

export function vendasNaTela(o: { ate: string; vendas: number; centavos: number; verValores: boolean; antes: { rotulo: string; vendas: number; centavos: number } | null }): VendasAteAgora {
  if (!o.verValores)
    return {
      situacao: 'sem_valores', frase: o.vendas ? `${pedidos(o.vendas)} até ${o.ate}` : `Nenhum pedido até ${o.ate}`, ateAsHoras: o.ate, vendas: o.vendas, centavos: null, comparacao: null,
    };
  return {
    situacao: 'ok',
    frase: o.vendas ? `${reaisDe(o.centavos)} em ${pedidos(o.vendas)} até ${o.ate}` : `Nenhuma venda até ${o.ate}`,
    ateAsHoras: o.ate,
    vendas: o.vendas,
    centavos: o.centavos,
    comparacao: o.antes ? { ...o.antes, diferencaCentavos: o.centavos - o.antes.centavos } : null,
  };
}

export const SEM_VER_VENDAS: VendasAteAgora = { situacao: 'sem_dado', frase: 'O seu perfil não vê as vendas', ateAsHoras: null, vendas: null, centavos: null, comparacao: null };
export const VENDAS_COM_ERRO: VendasAteAgora = { situacao: 'erro', frase: 'Não consegui ler as vendas agora', ateAsHoras: null, vendas: null, centavos: null, comparacao: null };

export interface TurnoAgora {
  situacao: 'aberto' | 'fechado' | 'erro';
  abertos: number;
  desde: string | null;
  frase: string;
}

export function turnoNaTela(abertos: number, desde: Date | null): TurnoAgora {
  if (!abertos || !desde) return { situacao: 'fechado', abertos: 0, desde: null, frase: 'Nenhum caixa aberto agora' };
  const h = horaFalada(desde);
  return { situacao: 'aberto', abertos, desde: desde.toISOString(), frase: abertos === 1 ? `Caixa aberto desde ${h}` : `${abertos} caixas abertos, o primeiro desde ${h}` };
}

/** Até três perguntas prontas, pelo que o perfil da pessoa alcança. */
export function sugestoesDoInicio(o: { presidente: boolean; vendas: boolean; escala: boolean; estoque: boolean }): string[] {
  return [
    ...(o.vendas ? ['Como foi ontem?'] : []),
    ...(o.presidente ? ['O que vence esta semana?'] : []),
    ...(o.estoque ? ['O que está acabando no estoque?'] : []),
    ...(o.escala ? ['Quem trabalha hoje?'] : []),
  ].slice(0, 3);
}
