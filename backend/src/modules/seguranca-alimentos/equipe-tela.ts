import { diaCurto, diaInteiro, quandoDito } from '../cozinha/cozinha-textos';
import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { citarNorma, exigencia, numeroDaRegra } from '../cozinha/regras-da-cozinha';
import { cursoQueConta, horasDitas, mesesDoExame, NAO_E_EMPREGADO, topoDaPessoa, type Faixa, type Situacao } from './equipe-contas';
import type { CursoMandado, EquipeDaLoja, FuncaoSemResposta, PessoaDaAba } from './equipe.leitura';

// A ABA E A GAVETA DA EQUIPE, em palavras (protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Equipe e papéis"). Sem banco: do que foi
// lido (`equipe.leitura.ts`) ao que a tela escreve. A tela não faz conta nem formata data.
//
// O QUE NÃO APARECE AQUI PORQUE NÃO EXISTE: o resultado do exame, o papel dele e o motivo de alguém sair da comida.

/** "Gerente, responde pela cozinha". */
export const papelDe = (p: Pick<PessoaDaAba, 'funcao' | 'responde'>): string => `${p.funcao || 'Sem função no cadastro'}${p.responde ? ', responde pela cozinha' : ''}`;

export interface LinhaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  situacao: Situacao;
  curso: string;
  exame: string;
  /** Hoje, longe da comida. */
  fora: boolean;
}
export const linhaDaPessoa = (p: PessoaDaAba): LinhaDaPessoa => ({
  id: p.id, nome: p.nome, funcao: papelDe(p), situacao: p.conta.situacao, curso: p.conta.curso.texto, exame: p.conta.exame.texto, fora: p.fora !== null,
});

/** Um curso que a loja anotou, na lista da gaveta. */
export interface CursoNaTela {
  id: string;
  dia: string;
  horas: string;
  papel: string;
  quem: string | null;
}
/** O que quem pede pode fazer com esta pessoa, e por que não. */
export interface OQuePode {
  /** Anotar o curso e o exame dela. */
  anotar: boolean;
  porque: string | null;
  /** A data do exame entra pela Saúde e segurança: nulo se dá para anotar. */
  exameNao: string | null;
  /** Mandar o curso e tirar da comida: vale para qualquer pessoa da lista. */
  mandar: boolean;
}
export interface GavetaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  loja: { id: string; nome: string };
  topo: Faixa;
  curso: {
    feitoEm: string;
    horas: string | null;
    /** "Com o certificado", "Sem o certificado". */
    papel: string | null;
    pede: string;
    fonte: string | null;
    /** Do mais novo ao mais antigo. */
    todos: CursoNaTela[];
    mandado: string | null;
  };
  exame: { ultimo: string; ate: string | null; pede: string; fonte: string | null; aviso: string };
  hoje: { fora: { id: string; frase: string } | null; fonte: string | null };
  /** O botão principal: o que falta primeiro. Nulo: está em dia. */
  acao: 'curso' | 'exame' | null;
  pode: OQuePode;
  versao: string;
  versaoNaSaude: string | null;
}

function oCursoQuePede(e: Pick<EquipeDaLoja, 'regra' | 'uf' | 'hoje'>, p: Pick<PessoaDaAba, 'responde'>): { pede: string; fonte: string | null } {
  if (e.regra.curso) return { pede: `${horasDitas(e.regra.curso.valor)}, com o certificado`, fonte: citarNorma(e.regra.curso) };
  const n = numeroDaRegra(p.responde ? 'curso_do_responsavel' : 'curso_repetir', e.uf, e.hoje);
  return { pede: p.responde ? 'Curso com certificado' : 'Treino de tempos em tempos', fonte: n ? citarNorma(n) : null };
}

/** "Mandado em 12/01, para terminar até 29/01." */
export function mandadoDito(m: CursoMandado | null, hoje: string, relogio: RelogioDaLoja): string | null {
  if (!m) return null;
  const quando = diaCurto(relogio.dia(m.em));
  if (!m.prazo) return `Mandado em ${quando}.`;
  return m.prazo < hoje ? `Mandado em ${quando}. O prazo era ${diaCurto(m.prazo)}, e o certificado não chegou.` : `Mandado em ${quando}, para terminar até ${diaCurto(m.prazo)}.`;
}

export const GUARDO_SO_A_DATA = 'Guardo só a data. O papel e o resultado não entram no Regem.';
export const DE_QUEM_NAO_E_EMPREGADO = 'O Regem guarda a data do exame de quem é empregado. De quem não é, peça o papel e confira o dia.';

export function gavetaDaPessoa(e: EquipeDaLoja, p: PessoaDaAba, pode: OQuePode, relogio: RelogioDaLoja, agora: Date): GavetaDaPessoa {
  const conta = cursoQueConta(p, e.regra);
  const { curso, exame, situacao } = p.conta;
  return {
    id: p.id, nome: p.nome, funcao: papelDe(p), loja: { id: e.loja.id, nome: e.loja.nome },
    topo: topoDaPessoa(p.conta, e.regra, p.responde),
    curso: {
      feitoEm: conta ? diaInteiro(conta.dia) : 'Nada guardado', horas: conta ? horasDitas(conta.horas) : null, papel: conta ? papelDoCurso(conta.certificado) : null,
      ...oCursoQuePede(e, p),
      todos: [...p.cursos].reverse().map((c) => ({ id: c.id, dia: diaInteiro(c.dia), horas: horasDitas(c.horas), papel: [papelDoCurso(c.certificado), c.escola].filter(Boolean).join(', '), quem: c.por })),
      mandado: mandadoDito(p.mandado, e.hoje, relogio),
    },
    exame: p.empregado
      ? {
          ultimo: p.exame ? diaInteiro(p.exame) : 'Sem a data', ate: exame.ate ? diaInteiro(exame.ate) : null,
          pede: `A cada ${mesesDoExame(p, e.regra)} meses`, fonte: e.regra.exame ? citarNorma(e.regra.exame) : null, aviso: GUARDO_SO_A_DATA,
        }
      : { ultimo: NAO_E_EMPREGADO, ate: null, pede: e.regra.exame ? `A cada ${e.regra.exame.valor} meses` : 'O que o contrato pede', fonte: e.regra.exame ? citarNorma(e.regra.exame) : null, aviso: DE_QUEM_NAO_E_EMPREGADO },
    hoje: {
      fora: p.fora ? { id: p.fora.id, frase: `Fora da comida hoje, desde ${quandoDito(p.fora.desde, agora.getTime(), relogio).replace(/^às /, 'as ')}${p.fora.quem ? `. Quem anotou: ${p.fora.quem}` : ''}.` } : null,
      fonte: exigencia('sair_da_comida', e.uf, e.hoje).fonte,
    },
    acao: situacao === 'ok' ? null : curso.situacao !== 'ok' ? 'curso' : 'exame',
    pode, versao: p.versao, versaoNaSaude: p.versaoNaSaude,
  };
}
const papelDoCurso = (certificado: boolean): string => (certificado ? 'Com o certificado' : 'Sem o certificado');

/** Os nomes de quem falta, para "O que falta" e para a pasta. O curso que vence logo ainda vale; a data do exame que vence logo já se pede. */
export const semCurso = (e: Pick<EquipeDaLoja, 'pessoas'>): string[] => e.pessoas.filter((p) => p.conta.curso.situacao === 'falta').map((p) => p.nome);
export const semExame = (e: Pick<EquipeDaLoja, 'pessoas'>): string[] => e.pessoas.filter((p) => p.conta.exame.situacao !== 'ok').map((p) => p.nome);
/** Quantas pessoas estão numa função que ninguém respondeu. */
export const quantasSemResposta = (l: readonly FuncaoSemResposta[]): number => l.reduce((n, f) => n + f.pessoas.length, 0);
