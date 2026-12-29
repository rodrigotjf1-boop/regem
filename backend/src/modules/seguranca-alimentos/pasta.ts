import { somarDias } from '../../common/data';
import { mesSeguinte, type RelogioDaLoja } from '../cozinha/cozinha-contas';
import type { FolhaDoMes } from '../cozinha/cozinha-planilha-pdf';
import { diaInteiro, mesDito } from '../cozinha/cozinha-textos';
import { numeroQueValeOuVem } from '../cozinha/regras-da-cozinha';
import { cursoQueConta, horasDitas, junta, plural } from './equipe-contas';
import { gavetaDaPessoa, papelDe, semCurso } from './equipe-tela';
import type { EquipeDaLoja } from './equipe.leitura';
import type { Secao } from './procedimentos';
import type { PecaLida, ProcedimentosDaLoja } from './procedimentos.leitura';

// A PASTA DO FISCAL (fase S3; SA-14; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "A pasta do fiscal"): o que o fiscal costuma
// pedir da cozinha, num arquivo só. Sem banco: do que foi lido (`pasta.service.ts`) às linhas da aba e ao texto da folha.
//
// ELA ABRE SEMPRE, também incompleta: a primeira folha diz o que falta. O que não foi lido sai escrito como "não consegui ler", e nunca como
// "está em dia" (V37). Nada é preenchido para ela ficar bonita: o espaço em branco sai em branco.

export const PARTES_DA_PASTA = ['procedimentos', 'planilhas', 'cursos', 'licenca', 'agua', 'pragas'] as const;
export type ParteDaPasta = (typeof PARTES_DA_PASTA)[number];
const NOMES: Record<ParteDaPasta, string> = {
  procedimentos: 'Manual e procedimentos', planilhas: 'Planilhas de temperatura', cursos: 'Certificados do curso', licenca: 'Licença sanitária', agua: "Limpeza da caixa-d'água", pragas: 'Dedetização',
};
/** O tipo do papel em Vencimentos. */
export const PAPEL_DA_PARTE: Partial<Record<ParteDaPasta, string>> = { licenca: 'licenca_sanitaria', agua: 'caixa_dagua', pragas: 'pragas' };

export interface PapelDaPasta {
  id: string;
  tipo: string;
  nome: string;
  numero: string | null;
  orgao: string | null;
  venceEm: string | null;
  temArquivo: boolean;
  mime: string | null;
  /** Quem pede a pasta pode abrir este papel (VD-2). */
  abre: boolean;
}
export interface MesDaPasta {
  mes: string;
  /** Era para medir alguma vez, ou alguém mediu. */
  temMedida: boolean;
  brancos: number;
}
export interface OQueTemNaPasta {
  e: EquipeDaLoja;
  procedimentos: ProcedimentosDaLoja;
  /** Nulo: a loja não mede pelo Regem. Indefinido: não deu para ler agora. */
  planilhas: MesDaPasta[] | null | undefined;
  /** Indefinido: não deu para ler agora. `naoSeAplica`: os tipos que a loja disse que não tem. */
  papeis: { guardados: PapelDaPasta[]; naoSeAplica: string[] } | undefined;
}
export interface LinhaDaPasta {
  parte: ParteDaPasta;
  nome: string;
  texto: string;
  ok: boolean;
}

/** O mês de agora e o anterior, sempre; e os que cobrem o tempo que a regra manda guardar (30 dias na nacional, 180 em São Paulo). */
export function mesesDaPasta(uf: string | null, hoje: string): string[] {
  const este = hoje.slice(0, 7);
  const passado = somarDias(`${este}-01`, -1).slice(0, 7);
  const dias = numeroQueValeOuVem('guardar_dias', uf, hoje)?.valor ?? 30;
  const primeiro = somarDias(hoje, -dias).slice(0, 7);
  const meses: string[] = [];
  for (let m = primeiro < passado ? primeiro : passado; m <= este; m = mesSeguinte(m)) meses.push(m);
  return meses;
}

const NAO_LI = 'Não consegui ler agora. Tente de novo';

function dosProcedimentos({ lista, manual }: ProcedimentosDaLoja): Omit<LinhaDaPasta, 'parte' | 'nome'> {
  const assinados = lista.filter((x) => x.situacao === 'ok').length;
  const semManual = manual.situacao !== 'ok';
  return { texto: `${assinados} de ${lista.length} assinados${semManual ? ', e falta o manual' : ''}`, ok: assinados === lista.length && !semManual };
}
function dasPlanilhas(meses: OQueTemNaPasta['planilhas'], hoje: string): Omit<LinhaDaPasta, 'parte' | 'nome'> {
  if (meses === undefined) return { texto: NAO_LI, ok: false };
  if (!meses) return { texto: 'A loja não mede pelo Regem. Junte a planilha de papel', ok: false };
  const com = meses.filter((m) => m.temMedida);
  if (!com.length) return { texto: 'Nenhuma medida anotada ainda', ok: false };
  const brancos = com.filter((m) => m.brancos > 0);
  const total = brancos.reduce((n, m) => n + m.brancos, 0);
  if (!total) return { texto: com.length > 2 ? `Sem espaço em branco, de ${mesDito(com[0].mes, hoje)} a ${mesDito(com[com.length - 1].mes, hoje)}` : `Sem espaço em branco em ${junta(com.map((m) => mesDito(m.mes, hoje)))}`, ok: true };
  if (brancos.length > 2) return { texto: `${plural(total, 'espaço em branco', 'espaços em branco')} em ${brancos.length} meses`, ok: false };
  return { texto: junta(brancos.map((m, i) => `${i ? m.brancos : plural(m.brancos, 'espaço em branco', 'espaços em branco')} em ${mesDito(m.mes, hoje)}`)), ok: false };
}
function dosCursos(e: EquipeDaLoja): Omit<LinhaDaPasta, 'parte' | 'nome'> {
  if (!e.pessoas.length) return { texto: 'Falta dizer quem mexe com a comida', ok: false };
  const sem = semCurso(e).length;
  return { texto: `${e.pessoas.length - sem} de ${plural(e.pessoas.length, 'pessoa', 'pessoas')}`, ok: !sem };
}
/** Nulo: a loja disse que não tem (a casa sem caixa-d'água). */
function doPapel(t: OQueTemNaPasta, tipo: string): Omit<LinhaDaPasta, 'parte' | 'nome'> | null {
  if (!t.papeis) return { texto: NAO_LI, ok: false };
  const guardados = t.papeis.guardados.filter((p) => p.tipo === tipo);
  if (!guardados.length) return t.papeis.naoSeAplica.includes(tipo) ? null : { texto: 'Não está em Vencimentos', ok: false };
  // Do que quem pede pode abrir, o que vale por mais tempo. O papel só do presidente não diz nem a data a quem não pode ver.
  const [p] = guardados.filter((x) => x.abre).sort((a, b) => (a.venceEm === b.venceEm ? 0 : (a.venceEm ?? '9999') > (b.venceEm ?? '9999') ? -1 : 1));
  if (!p) return { texto: 'Só o presidente abre este papel. Peça a ele', ok: false };
  if (p.venceEm && p.venceEm < t.e.hoje) return { texto: `Venceu em ${diaInteiro(p.venceEm)}`, ok: false };
  const ate = p.venceEm ? `Vale até ${diaInteiro(p.venceEm)}` : 'Está em Vencimentos, sem a data de validade';
  return p.temArquivo ? { texto: ate, ok: true } : { texto: `${ate}, mas sem a foto do papel`, ok: false };
}

/** As linhas da aba e da primeira folha. */
export function linhasDaPasta(t: OQueTemNaPasta): LinhaDaPasta[] {
  return PARTES_DA_PASTA.flatMap((parte): LinhaDaPasta[] => {
    const tipo = PAPEL_DA_PARTE[parte];
    const l = tipo ? doPapel(t, tipo) : parte === 'procedimentos' ? dosProcedimentos(t.procedimentos) : parte === 'planilhas' ? dasPlanilhas(t.planilhas, t.e.hoje) : dosCursos(t.e);
    return l ? [{ parte, nome: NOMES[parte], ...l }] : [];
  });
}

// ─── O que vai escrito ───────────────────────────────────────────────────────

export interface TextoNaPasta {
  titulo: string;
  sub: string;
  secoes: Secao[];
  leram: string;
}
export interface PapelNaPasta {
  titulo: string;
  linhas: { nome: string; valor: string }[];
  /** A foto do papel. Nula: `aviso` diz por quê. */
  imagem: Buffer | null;
  aviso: string | null;
}
export interface PastaEmTexto {
  loja: string;
  montada: string;
  dia: string;
  linhas: LinhaDaPasta[];
  /** O que falta, com os nomes: vai na primeira folha. */
  falta: string[];
  /** O que o Regem não guarda, e quem mostra é a loja. */
  naLoja: string[];
  textos: TextoNaPasta[];
  curso: { pede: string; pessoas: { nome: string; funcao: string; curso: string; papel: string }[] };
  planilhas: FolhaDoMes[];
  papeis: Partial<Record<ParteDaPasta, PapelNaPasta[]>>;
}

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

/** A linha do que falta, com o que a aba já sabe dizer melhor: os nomes. */
function oQueFaltaNaPasta(t: OQueTemNaPasta, linhas: readonly LinhaDaPasta[]): string[] {
  return linhas.filter((l) => !l.ok).map((l) => {
    if (l.parte === 'procedimentos') {
      const { lista, manual } = t.procedimentos;
      return `Falta assinar: ${junta([manual, ...lista].filter((x) => x.situacao !== 'ok').map((x) => x.nome))}.`;
    }
    if (l.parte === 'cursos' && t.e.pessoas.length) return `Falta o curso de ${junta(semCurso(t.e))}.`;
    return `${l.nome}: ${minuscula(l.texto)}.`;
  });
}

const textoAssinado = (x: PecaLida, e: EquipeDaLoja, relogio: RelogioDaLoja): TextoNaPasta[] => {
  const a = x.assinatura;
  if (!a) return [];
  const leram = e.pessoas.filter((p) => x.leram.includes(p.id)).map((p) => p.nome);
  return [
    {
      titulo: x.nome, sub: `Versão ${a.versao}. Vale desde ${diaInteiro(a.valeDesde)}. Assinado por ${a.por ?? 'quem responde pela loja'} em ${diaInteiro(relogio.dia(a.em))}, às ${relogio.hora(a.em)}.`,
      secoes: a.texto, leram: leram.length ? `Leram ${leram.length} de ${e.pessoas.length}: ${junta(leram)}.` : 'Ninguém da equipe confirmou a leitura ainda.',
    },
  ];
};

export function pastaEmTexto(
  t: OQueTemNaPasta, d: { relogio: RelogioDaLoja; agora: Date; quem: string | null; planilhas: FolhaDoMes[]; papeis: PastaEmTexto['papeis'] },
): PastaEmTexto {
  const { e, procedimentos } = t;
  const linhas = linhasDaPasta(t);
  const nada = { anotar: false, porque: null, exameNao: null, mandar: false };
  const { pede, fonte } = e.pessoas.length ? gavetaDaPessoa(e, e.pessoas[0], nada, d.relogio, d.agora).curso : { pede: '', fonte: null };
  return {
    loja: e.loja.nome, dia: diaInteiro(e.hoje), linhas, falta: oQueFaltaNaPasta(t, linhas),
    montada: `Montada em ${diaInteiro(e.hoje)}, às ${d.relogio.hora(d.agora.getTime())}${d.quem ? `, por ${d.quem}` : ''}`,
    naLoja: ['Os atestados de saúde da equipe (ASO). O Regem guarda só a data: mostre os papéis.', 'Os certificados do curso, em papel. Aqui estão o dia e as horas de cada um.'],
    textos: [procedimentos.manual, ...procedimentos.lista].flatMap((x) => textoAssinado(x, e, d.relogio)),
    curso: {
      pede: pede ? `A regra pede: ${minuscula(pede)}${fonte ? ` (${fonte})` : ''}.` : '',
      pessoas: e.pessoas.map((p) => {
        const c = cursoQueConta(p, e.regra);
        return { nome: p.nome, funcao: papelDe(p), curso: c ? `${diaInteiro(c.dia)}, ${horasDitas(c.horas)}` : 'Sem o curso', papel: c ? (c.certificado ? 'Com o certificado' : 'Sem o certificado') : '' };
      }),
    },
    planilhas: d.planilhas, papeis: d.papeis,
  };
}

/** Os dados de um papel, antes da foto dele. */
export const papelNaPasta = (p: PapelDaPasta, foto: Pick<PapelNaPasta, 'imagem' | 'aviso'>): PapelNaPasta => ({
  titulo: p.nome,
  linhas: [
    ...(p.numero ? [{ nome: 'Número', valor: p.numero }] : []), ...(p.orgao ? [{ nome: 'Quem emitiu', valor: p.orgao }] : []),
    { nome: 'Vale até', valor: p.venceEm ? diaInteiro(p.venceEm) : 'Sem a data' },
  ],
  ...foto,
});

/** "Pasta para a fiscalização - Loja Centro - 19-01-2027.pdf". */
export const nomeDaPasta = (p: Pick<PastaEmTexto, 'loja' | 'dia'>): string => `Pasta para a fiscalização - ${p.loja} - ${p.dia}`.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) + '.pdf';
