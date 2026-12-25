import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  MOTIVOS_DA_PERGUNTA,
  VERSAO_DA_FICHA,
  campoPronto,
  clausulaLimpa,
  lerCampoDaPessoa,
  naOrdemDaFicha,
  perguntaDe,
  type CampoLido,
  type MotivoDaPergunta,
  type Partes,
  type Pergunta,
} from './ficha';
import { seloConfere, type CampoSelado } from './selo';

// LEITOR DE DOCUMENTOS (LD1) — A FICHA QUE VOLTA DA TELA. A leitura não grava nada: ela manda a ficha à tela, a pessoa confere,
// muda o que quiser e manda a mesma ficha de volta com o "Guardar". Aqui ela é lida de novo do zero, no formato fechado:
//   · só as chaves que a ficha tem (V158); a que sobra é 400 com o nome;
//   · cada campo no tipo dele, sem dado de pessoa — o que foi digitado passa pela mesma trava do que foi lido;
//   · o campo com o selo desta leitura continua "lido no papel", com a página e o trecho; mudado, ou sem selo, vale como
//     preenchido à mão, sem página nem trecho.
// O texto, o rótulo e o lugar que a tela mostra não são lidos daqui: saem de novo do servidor. Puro.

/** A ficha como a tela a recebe e devolve. */
export interface FichaNaTela {
  versao: number;
  campos: Array<CampoLido & { selo?: string | null }>;
  perguntas: Pergunta[];
  /** O papel traz uma frase que manda fazer alguma coisa. */
  mandaFazer: boolean;
  /** Só estas páginas do arquivo foram lidas. `null` = todas. */
  paginasLidas: number[] | null;
}

export interface FichaRecebida {
  campos: CampoLido[];
  perguntas: Pergunta[];
  mandaFazer: boolean;
  paginasLidas: number[] | null;
  /** Os campos que a leitura deu e a pessoa mudou: o rótulo, e o selo que veio com cada um (a conta devolve o mesmo à tela). */
  mudados: Array<{ chave: string; rotulo: string; selo: string }>;
  origem: 'ia' | 'pessoa';
}

/** De onde a ficha diz que saiu. Sem o resumo do arquivo, nenhum selo vale. */
export interface DeOndeVeioAFicha {
  tenantId: string;
  sha256: string | null;
  tipo: string;
}

const MAX_ITENS = 60;
const DA_FICHA = ['versao', 'campos', 'perguntas', 'mandaFazer', 'paginasLidas'];
// O que a tela recebeu junto do campo e devolve sem mudar: aceito e não lido.
const DO_CAMPO = ['chave', 'partes', 'pagina', 'clausula', 'trecho', 'duasVezes', 'noArquivo', 'selo', 'rotulo', 'texto', 'onde', 'origem'];
const DA_PERGUNTA = ['chave', 'motivo', 'pagina', 'clausula', 'leituras', 'rotulo', 'texto', 'onde', 'decide'];
const DA_LEITURA = ['partes', 'texto'];

const recusa = (message: string): BadRequestException => new BadRequestException({ message, code: 'LEITOR_FICHA_INVALIDA' });
const ehObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function so(v: unknown, chaves: readonly string[], oque: string): Record<string, unknown> {
  if (!ehObjeto(v)) throw recusa(`${oque}: mande no formato da leitura.`);
  const sobra = Object.keys(v).filter((k) => !chaves.includes(k));
  if (sobra.length) throw recusa(`${oque}: a ficha não tem ${sobra.slice(0, 5).join(', ')}.`);
  return v;
}

function lista(v: unknown, oque: string): unknown[] {
  if (!Array.isArray(v)) throw recusa(`${oque}: mande uma lista.`);
  if (v.length > MAX_ITENS) throw recusa(`${oque}: até ${MAX_ITENS}.`);
  return v;
}

const paginaDe = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5_000 ? v : null);
const textoAte = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);

/** As páginas lidas, em ordem e sem repetir. `null` = todas. */
function paginasDe(v: unknown): number[] | null {
  if (v === undefined || v === null) return null;
  const l = Array.isArray(v) ? v : [];
  const certas = l.length > 0 && l.length <= 100 && l.every((p, i) => paginaDe(p) !== null && (i === 0 || (p as number) > (l[i - 1] as number)));
  if (!certas) throw recusa('As páginas lidas: mande como vieram da leitura.');
  return l as number[];
}

/** O multipart manda a ficha como texto; a rota em JSON, como objeto. */
function abrir(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    throw recusa('A ficha: mande no formato da leitura.');
  }
}

function lerCampo(cru: unknown, onde: DeOndeVeioAFicha, hoje: string): { campo: CampoLido; seloVelho: string | null } {
  const c = so(cru, DO_CAMPO, 'Campo');
  const lido = lerCampoDaPessoa(onde.tipo, c.chave, c.partes, hoje);
  if ('erro' in lido) throw recusa(lido.erro);
  const selado: CampoSelado = {
    chave: lido.chave,
    partes: lido.partes,
    pagina: paginaDe(c.pagina),
    clausula: textoAte(c.clausula, 40),
    trecho: textoAte(c.trecho, 300),
    duasVezes: c.duasVezes === true,
    noArquivo: typeof c.noArquivo === 'boolean' ? c.noArquivo : null,
  };
  const selo = textoAte(c.selo, 80) || null;
  const doPapel = !!selo && !!onde.sha256 && seloConfere({ tenantId: onde.tenantId, sha256: onde.sha256, tipo: onde.tipo }, selado, selo);
  const campo = campoPronto(
    onde.tipo,
    lido.chave,
    lido.partes,
    doPapel ? { ...selado, origem: 'papel' } : { pagina: null, clausula: null, trecho: null, duasVezes: false, noArquivo: null, origem: 'pessoa' },
  );
  if (!campo) throw recusa('Um dos campos não dá para guardar assim. Confira e tente de novo.');
  return { campo, seloVelho: doPapel ? null : selo };
}

function lerPergunta(cru: unknown, onde: DeOndeVeioAFicha, hoje: string): Pergunta {
  const p = so(cru, DA_PERGUNTA, 'O que ficou sem ler');
  if (typeof p.motivo !== 'string' || !(MOTIVOS_DA_PERGUNTA as readonly string[]).includes(p.motivo)) throw recusa('O que ficou sem ler: mande como veio da leitura.');
  const leituras = lista(p.leituras ?? [], 'As duas leituras').map((l): Partes => {
    const lida = lerCampoDaPessoa(onde.tipo, p.chave, so(l, DA_LEITURA, 'As duas leituras').partes, hoje);
    if ('erro' in lida) throw recusa(lida.erro);
    return lida.partes;
  });
  if (leituras.length > 2) throw recusa('As duas leituras: até 2.');
  const pergunta = perguntaDe(onde.tipo, String(p.chave), p.motivo as MotivoDaPergunta, { pagina: paginaDe(p.pagina), clausula: clausulaLimpa(p.clausula) }, leituras);
  if (!pergunta) throw recusa('Este papel não tem este campo.');
  return pergunta;
}

/** Lê a ficha que a tela mandou. O que não está no formato é 400 com o que conferir; a versão antiga, 409. */
export function lerFichaRecebida(cru: unknown, onde: DeOndeVeioAFicha, hoje: string): FichaRecebida {
  const f = so(abrir(cru), DA_FICHA, 'A ficha');
  if (f.versao !== VERSAO_DA_FICHA) throw new ConflictException({ message: 'O Regem foi atualizado enquanto você conferia. Abra o papel de novo.', code: 'LEITOR_VERSAO' });
  if (f.mandaFazer !== undefined && typeof f.mandaFazer !== 'boolean') throw recusa('A ficha: mande no formato da leitura.');
  const lidos = lista(f.campos, 'Os campos').map((c) => lerCampo(c, onde, hoje));
  const campos = lidos.map((l) => l.campo);
  const chaves = campos.map((c) => c.chave);
  const repetido = campos.find((c, i) => chaves.indexOf(c.chave) !== i);
  if (repetido) throw recusa(`${repetido.rotulo}: veio duas vezes.`);
  // A pergunta que a pessoa respondeu virou campo: some daqui.
  const perguntas = lista(f.perguntas ?? [], 'O que ficou sem ler')
    .map((p) => lerPergunta(p, onde, hoje))
    .filter((p, i, todas) => !chaves.includes(p.chave) && todas.findIndex((x) => x.chave === p.chave) === i);
  const mudados = lidos.flatMap((l) => (l.seloVelho ? [{ chave: l.campo.chave, rotulo: l.campo.rotulo, selo: l.seloVelho }] : []));
  return {
    campos: naOrdemDaFicha(onde.tipo, campos),
    perguntas: naOrdemDaFicha(onde.tipo, perguntas),
    mandaFazer: f.mandaFazer === true,
    paginasLidas: paginasDe(f.paginasLidas),
    mudados,
    origem: mudados.length || perguntas.length || campos.some((c) => c.origem === 'papel') ? 'ia' : 'pessoa',
  };
}
