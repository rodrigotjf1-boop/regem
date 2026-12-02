import { createHash } from 'crypto';
import { lerInstante } from './cursor-integracao';
import { textoCanonico } from './venda-integracao';

// O RESUMO DO MARKETING que o Liame manda ao Regem (PC11a do `docs/plano-mister-marketing.md`, mig 541) — as regras sem
// banco: o tamanho, a versão do formato, os links (só do endereço do Liame, D-PC-47), o texto que pode entrar (nunca dado de
// cliente, comentário, Direct, segredo ou token — §1 do plano), as datas, o período e a guarda (13 meses; 30 dias depois de
// a loja perder a permissão, D-PC-49). O formato em si (cada campo, com o decorador) está em
// `dto/marketing-resumo-integracao.dto.ts`.

/** A permissão da rota (opcional e desligada no clique, D-PC-40). */
export const ESCOPO_DO_RESUMO = 'marketing.resumo.enviar' as const;

/** As versões do formato que este Regem entende. Versão nova do lado do Liame → 422 `formato-nao-suportado`. */
export const FORMATOS_DO_RESUMO: readonly number[] = [1];

/** O corpo cabe em 64 KB (bytes do JSON como chegou). */
export const TAMANHO_MAXIMO_DO_RESUMO = 64 * 1024;

export const TIPOS_DO_RESUMO = ['semana', 'dia', 'aviso'] as const;
export type TipoDoResumo = (typeof TIPOS_DO_RESUMO)[number];

/** D-PC-49: guarda 13 meses pela hora de geração; 30 dias depois de a loja perder a permissão. */
export const MESES_GUARDADOS = 13;
export const DIAS_DEPOIS_DA_PERMISSAO = 30;

/** A hora de geração pode estar até 5 minutos à frente do relógio do Regem (o relógio do Liame não é o nosso). */
export const FOLGA_DO_RELOGIO_MS = 5 * 60_000;

/**
 * D-PC-47: o Regem só aceita link do endereço do Liame — nunca monta um, nunca segue outro. O padrão é o endereço de produção
 * do Liame; a variável troca a lista inteira (teste, desenvolvimento): origens `https://` separadas por vírgula, sem caminho.
 */
export const LINKS_DO_LIAME = { env: 'INTEGRACAO_LIAME_LINKS', padrao: ['https://app.agencialiame.com'] as readonly string[] };

/** As origens aceitas nos links (só `https://host[:porta]`, sem caminho). Variável torta ou vazia → o padrão. */
export function origensDoLiame(env: Record<string, string | undefined> = process.env): string[] {
  const bruto = String(env[LINKS_DO_LIAME.env] ?? '').trim();
  if (!bruto) return [...LINKS_DO_LIAME.padrao];
  const lidas: string[] = [];
  for (const parte of bruto.split(',').map((p) => p.trim()).filter(Boolean)) {
    try {
      const u = new URL(parte);
      if (u.protocol !== 'https:' || u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) continue;
      lidas.push(u.origin);
    } catch {
      /* origem torta: fica de fora */
    }
  }
  return lidas.length ? lidas : [...LINKS_DO_LIAME.padrao];
}

/** O link é do endereço do Liame? `https`, sem usuário e senha, da origem da lista, até 500 caracteres. */
export function linkDoLiame(v: unknown, origens: readonly string[] = origensDoLiame()): boolean {
  if (typeof v !== 'string' || v.length < 10 || v.length > 500 || /\s/.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && origens.includes(u.origin);
  } catch {
    return false;
  }
}

/**
 * Caractere de controle (C0, DEL e C1: `\p{Cc}`) e os separadores de linha e de parágrafo do Unicode (`\p{Zl}`, `\p{Zp}`). Pela
 * classe Unicode, nunca pelo escape do número: a ferramenta de escrita grava o escape cru e o separador de linha cru quebra o
 * arquivo (LIC-306).
 */
const CONTROLE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/**
 * O texto livre que pode entrar (o nome de uma campanha, de uma data, de um produto; a sugestão e o porquê): curto, sem
 * caractere de controle e sem nada que pareça dado de pessoa, link ou segredo. Devolve o motivo da recusa, ou nulo.
 * É a rede de segurança do formato (que já não tem campo para cliente, comentário ou Direct): não reconhece um nome de
 * pessoa escrito no meio de uma frase — isso fica com o Liame, que monta o texto por código (§9.3 do plano do Liame).
 */
export function motivoDoTexto(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return 'precisa ser texto';
  const t = v.trim();
  if (!t) return 'não pode ficar vazio';
  if (v.length > max) return `pode ter até ${max} caracteres`;
  if (CONTROLE.test(v)) return 'não pode ter quebra de linha nem caractere de controle';
  if (/(https?:\/\/|www\.)/i.test(v)) return 'não pode ter endereço da internet (o link vai no campo link)';
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(v)) return 'não pode ter e-mail';
  if (/(^|[^\w])@\w/.test(v)) return 'não pode ter @ de perfil';
  // 10 dígitos ou mais seguidos (com espaço, ponto, traço ou parênteses no meio): telefone, CPF, CNPJ.
  if (/\d(?:[\s.()-]*\d){9,}/.test(v)) return 'não pode ter telefone ou documento';
  if (/\b(rgm_it_|dms_lg_|whsec_|sk-[a-z0-9]|bearer\s)/i.test(v) || /\beyJ[\w-]{8,}\.[\w-]{8,}/.test(v)) return 'não pode ter chave de acesso';
  if (/[A-Za-z0-9_+/=-]{32,}/.test(v)) return 'não pode ter sequência longa sem espaço (parece chave de acesso)';
  return null;
}

/** "AAAA-MM-DD" que existe no calendário. */
export function dataValida(v: unknown): boolean {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [a, m, d] = v.split('-').map(Number);
  if (a < 2000 || a > 2200 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/** O instante ISO 8601 com fuso, normalizado em UTC com microssegundos; torto → nulo. */
export function instanteNormalizado(v: unknown): string | null {
  try {
    return lerInstante(v, 'instante');
  } catch {
    return null;
  }
}

/** A chave do aviso (a referência do tipo aviso): minúsculas, números e `._:-`, até 80. */
export const FORMATO_DA_CHAVE_DO_AVISO = /^[a-z0-9][a-z0-9._:-]{0,79}$/;

/** Uma palavra-chave estável (o objetivo, a métrica, a situação da campanha): minúsculas e `_`, até 40. */
export const FORMATO_DA_CHAVE = /^[a-z][a-z0-9_]{0,39}$/;

const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

/**
 * As regras que cruzam campos (o formato de cada campo já passou): o período e a referência de cada tipo, o que cada tipo
 * leva e a hora de geração. Devolve as frases dos problemas (vazio = vale).
 */
export function problemasDoResumo(
  c: { tipo: TipoDoResumo; referencia: string; periodo?: { de: string; ate: string } | null; blocos?: Record<string, unknown> | null; aviso?: unknown },
  geradoEm: string,
  agoraMs: number = Date.now(),
): string[] {
  const p: string[] = [];
  if (c.tipo === 'aviso') {
    if (!FORMATO_DA_CHAVE_DO_AVISO.test(c.referencia)) p.push('referencia do aviso: minúsculas, números e ._:- (até 80)');
    if (c.periodo) p.push('o aviso não leva periodo');
    if (c.blocos) p.push('o aviso não leva blocos (o aviso vai em "aviso")');
    if (!c.aviso) p.push('o tipo aviso precisa do campo aviso');
  } else {
    if (c.aviso) p.push(`o tipo ${c.tipo} não leva o campo aviso (os avisos do resumo vão em blocos.avisos)`);
    if (!c.periodo) p.push(`o tipo ${c.tipo} precisa do periodo`);
    if (!c.blocos || !Object.values(c.blocos).some((b) => b !== undefined && b !== null)) p.push(`o tipo ${c.tipo} precisa de ao menos um bloco`);
    if (c.periodo) {
      const dias = diasEntre(c.periodo.de, c.periodo.ate);
      if (dias < 0) p.push('periodo: "de" depois de "ate"');
      else if (c.tipo === 'semana' && dias !== 6) p.push('periodo da semana: 7 dias (ate = de + 6)');
      else if (c.tipo === 'dia' && dias > 6) p.push('periodo da atualização do dia: de 1 a 7 dias');
      const esperada = c.tipo === 'semana' ? c.periodo.de : c.periodo.ate;
      if (c.referencia !== esperada) p.push(`referencia do tipo ${c.tipo}: ${c.tipo === 'semana' ? 'o primeiro dia (periodo.de)' : 'o último dia (periodo.ate)'}`);
    }
  }
  const gerado = Date.parse(geradoEm);
  if (gerado > agoraMs + FOLGA_DO_RELOGIO_MS) p.push('gerado_em no futuro (mais de 5 minutos à frente do relógio do Regem)');
  const limite = new Date(agoraMs);
  limite.setUTCMonth(limite.getUTCMonth() - MESES_GUARDADOS);
  if (gerado < limite.getTime()) p.push(`gerado_em com mais de ${MESES_GUARDADOS} meses (o Regem não guarda)`);
  return p;
}

/** O resumo do corpo (a ordem das chaves não importa): a repetição igual é reconhecida por ele. */
export function hashDoResumo(corpo: unknown): string {
  return createHash('sha256').update(textoCanonico(corpo), 'utf8').digest('hex');
}

/** O tamanho do corpo em bytes: o cru que chegou (`rawBody`), ou o JSON de novo quando ele não está à mão. */
export function bytesDoCorpo(cru: unknown, corpo: unknown): number {
  if (Buffer.isBuffer(cru)) return cru.length;
  try {
    return Buffer.byteLength(JSON.stringify(corpo ?? null), 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}
