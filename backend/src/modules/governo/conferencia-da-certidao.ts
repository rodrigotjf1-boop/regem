import { cnpjComMascara, cnpjDoCampo, raizDoCnpj } from '../../common/cnpj';
import { conferirValidade, DIAS_DE_VALIDADE, ehDaEmpresa, fichaDaCertidao, type TipoDeCertidao } from './certidoes.regras';
import { diaBr, noMeio } from './governo.textos';

// A CONFERÊNCIA DA CERTIDÃO (CG-2) — uma função só, para os dois lados: a gravação para na primeira recusa, e a leitura do arquivo mostra
// cada linha antes de a pessoa guardar (V74). O que não deu para ler é "confira": avisa, e não segura.

/** O que a certidão diz. "Positiva com efeito de negativa" (CTN, art. 206; CLT, art. 642-A, § 2º) vale como a negativa. */
export type ResultadoLido = 'negativa' | 'efeito_negativa' | 'positiva';
/** O que se guarda: a positiva não entra, porque não prova que está em dia. */
export type ResultadoGuardado = Exclude<ResultadoLido, 'positiva'>;

export type OQueSeConfere = 'certidao' | 'resultado' | 'cnpj' | 'validade' | 'mais_nova';

export interface Conferencia {
  oQue: OQueSeConfere;
  /** "confira" = não deu para conferir daqui: a pessoa olha no arquivo. "recusa" = assim não guarda. */
  estado: 'ok' | 'confira' | 'recusa';
  frase: string;
  code: string | null;
  details?: Record<string, unknown>;
}

export interface OQueFoiLido {
  tipo: TipoDeCertidao | null;
  resultado: ResultadoLido | null;
  /** Como está escrito no arquivo. */
  cnpj: string | null;
  emitidaEm: string | null;
  /** A data escrita; `null` = não está escrita, ou não deu para ler. */
  valeAte: string | null;
}

export interface AOndeVai {
  tipo: TipoDeCertidao;
  /** `null` = vale para a empresa toda. */
  loja: string | null;
  hoje: string;
  /** O CNPJ do cadastro fiscal: o da empresa, ou o da loja. */
  cnpj: string | null;
  /** O dia em que foi tirada a que está guardada. */
  guardadaDe: string | null;
}

/** "Certidão do FGTS". */
export const tituloDaCertidao = (tipo: TipoDeCertidao): string => fichaDaCertidao(tipo, { cnpj: null, estado: null, cidade: null }).nome;
/** No meio da frase: "certidão do FGTS". */
export const nomeDaCertidao = (tipo: TipoDeCertidao): string => noMeio(tituloDaCertidao(tipo));

const ok = (oQue: OQueSeConfere, frase: string): Conferencia => ({ oQue, estado: 'ok', frase, code: null });
const confira = (oQue: OQueSeConfere, frase: string): Conferencia => ({ oQue, estado: 'confira', frase, code: null });
const recusa = (oQue: OQueSeConfere, code: string, frase: string, details?: Record<string, unknown>): Conferencia => ({
  oQue, estado: 'recusa', frase, code, ...(details ? { details } : {}),
});

function aCertidao(lido: OQueFoiLido, para: AOndeVai): Conferencia {
  if (!lido.tipo) return confira('certidao', `Não deu para dizer qual certidão é. Confira se é a ${nomeDaCertidao(para.tipo)}.`);
  if (lido.tipo !== para.tipo)
    return recusa(
      'certidao', 'OUTRA_CERTIDAO', `Este arquivo é da ${nomeDaCertidao(lido.tipo)}, e aqui é a ${nomeDaCertidao(para.tipo)}. Envie no lugar dela.`, { tipo: lido.tipo },
    );
  return ok('certidao', `É a ${nomeDaCertidao(para.tipo)}.`);
}

function oResultado(lido: OQueFoiLido, para: AOndeVai): Conferencia[] {
  if (lido.resultado === 'positiva')
    return [
      recusa(
        'resultado', 'CERTIDAO_POSITIVA',
        'Esta certidão é positiva: ela aponta dívida, e não vale como em dia. Nada foi guardado. Anote que não saiu, com o que o órgão disse.',
      ),
    ];
  // A do FGTS só existe quando está regular: não há o que dizer.
  if (para.tipo === 'fgts') return [];
  if (lido.resultado === 'negativa') return [ok('resultado', 'É negativa: não aponta dívida.')];
  if (lido.resultado === 'efeito_negativa') return [ok('resultado', 'É positiva com efeito de negativa: há dívida parcelada ou suspensa, e ela vale como a negativa.')];
  return [confira('resultado', 'Não deu para ler se é negativa ou positiva. Confira no arquivo.')];
}

function oCnpj(lido: OQueFoiLido, para: AOndeVai): Conferencia {
  const deQuem = para.loja ? `da ${para.loja}` : 'da empresa';
  if (!lido.cnpj) return confira('cnpj', `O CNPJ não deu para ler. Confira se é o ${deQuem}.`);
  const cnpj = cnpjDoCampo(lido.cnpj);
  if (!cnpj) return recusa('cnpj', 'CNPJ_NAO_BATE', 'O CNPJ lido no arquivo não está completo. Confira na certidão.');
  if (!para.cnpj) return confira('cnpj', `O CNPJ é ${cnpjComMascara(cnpj)}. Falta o ${deQuem} no cadastro fiscal, e não dá para comparar.`);
  // As da empresa toda saem no CNPJ da matriz ou no de uma filial: o que vale é a raiz.
  const bate = ehDaEmpresa(para.tipo) ? raizDoCnpj(cnpj) === raizDoCnpj(para.cnpj) : cnpj === para.cnpj;
  if (!bate)
    return recusa('cnpj', 'CNPJ_NAO_BATE', `O CNPJ da certidão é ${cnpjComMascara(cnpj)}, e o ${deQuem} é ${cnpjComMascara(para.cnpj)}. Nada foi guardado.`);
  return ok('cnpj', `O CNPJ é o ${deQuem}: ${cnpjComMascara(cnpj)}.`);
}

/** A linha da validade, e até quando ela vale (`null` = ainda não dá para dizer). */
function aValidade(lido: OQueFoiLido, para: AOndeVai): { linha: Conferencia; valeAte: string | null } {
  if (!lido.emitidaEm) return { linha: recusa('validade', 'FALTA_A_EMISSAO', 'O dia em que ela foi tirada não deu para ler. Escreva o que está na certidão.'), valeAte: null };
  const v = conferirValidade(para.tipo, lido.emitidaEm, lido.valeAte, para.hoje);
  if (!v.ok) return { linha: recusa('validade', v.code, v.message), valeAte: null };
  if (!lido.valeAte)
    return {
      linha: confira('validade', `A validade não deu para ler. Pelos ${DIAS_DE_VALIDADE[para.tipo]} dias da regra, vai até ${diaBr(v.valeAte)}. Confira no arquivo.`),
      valeAte: v.valeAte,
    };
  return { linha: ok('validade', `Foi tirada em ${diaBr(lido.emitidaEm)} e vale até ${diaBr(v.valeAte)}${v.valeAte < para.hoje ? ': já venceu' : ''}.`), valeAte: v.valeAte };
}

/** Na ordem em que a gravação recusa. */
export function conferirACertidao(lido: OQueFoiLido, para: AOndeVai): { linhas: Conferencia[]; valeAte: string | null; cnpjConferido: boolean } {
  const certidao = aCertidao(lido, para);
  // O arquivo é de outra: a validade e o CNPJ dele não se medem pela regra desta.
  if (certidao.estado === 'recusa') return { linhas: [certidao], valeAte: null, cnpjConferido: false };
  const cnpj = oCnpj(lido, para);
  const validade = aValidade(lido, para);
  const linhas = [certidao, ...oResultado(lido, para), cnpj, validade.linha];
  if (lido.emitidaEm && para.guardadaDe && lido.emitidaEm < para.guardadaDe)
    linhas.push(recusa('mais_nova', 'JA_TEM_MAIS_NOVA', `Já está guardada uma mais nova, tirada em ${diaBr(para.guardadaDe)}. Esta foi tirada em ${diaBr(lido.emitidaEm)}.`));
  return { linhas, valeAte: validade.valeAte, cnpjConferido: cnpj.estado === 'ok' };
}
