import { DIAS_DA_EMPRESA, type Periodo } from '../ponto/afastamento';
import {
  abaixoDoPiso, afastamentosDeHoje, decidirAExperienciaAte, diasEntre, licencaDoPai, margemDaDataBase, prazoDaRescisao, proximaDataBase, proximoPagamento,
  somarDias, type DataBase,
} from './contas-dos-prazos';
import { datasDasFerias, type Folgas } from './ferias';
import { diasDas, feriasEmAberto, prazoDoPapel, type FeriasEmAberto, type FeriasNaEscala } from './ferias-em-aberto';
import { diaBr, mesEscrito, nomes, plural, primeiroNome, quantoFalta } from './textos';

// AS LINHAS: um prazo de uma pessoa, com as duas datas (a da lei e o último dia seguro) e a situação por UMA função (`situacaoDoPrazo`).
// A lista, a contagem, a gaveta e o aviso leem as linhas daqui (V74). Sem banco e sem relógio: quem chama traz a pessoa, a loja e o dia.
//
// O gerente nunca recebe linha que fale de salário ou de piso: quem monta diz `comValores`, e sem ele a linha não nasce (DP-4).

export const TIPOS_DE_PRAZO = ['falta', 'exper', 'rescisao', 'afasta', 'pai', 'piso', 'ferias', 'papel', 'pagar', 'base'] as const;
export type TipoDePrazo = (typeof TIPOS_DE_PRAZO)[number];

export const GRUPOS_DE_PRAZO = ['ferias', 'exper', 'rescisao', 'afasta', 'base', 'falta'] as const;
export type GrupoDePrazo = (typeof GRUPOS_DE_PRAZO)[number];
/** Em qual opção do filtro "Tipo de prazo" cada um entra. */
export const GRUPO_DO_TIPO: Record<TipoDePrazo, GrupoDePrazo> = {
  falta: 'falta', exper: 'exper', rescisao: 'rescisao', afasta: 'afasta', pai: 'afasta', piso: 'base', ferias: 'ferias', papel: 'ferias', pagar: 'ferias', base: 'base',
};

export const SITUACOES = ['passou', 'chegando', 'falta', 'emdia'] as const;
export type SituacaoDoPrazo = (typeof SITUACOES)[number];
export const NOME_DA_SITUACAO: Record<SituacaoDoPrazo, string> = {
  passou: 'Passou do dia seguro', chegando: 'Chegando', falta: 'Falta o dado', emdia: 'Em dia',
};

/** Até tantos dias, o prazo está chegando. */
export const CHEGANDO = 30;
/** Até tantos dias do último dia seguro, o prazo pede a pessoa. */
export const PEDE = 2;
/** O que já passou e ninguém respondeu continua na lista por tantos dias depois da data da lei. */
export const FICA_NA_LISTA = 30;

// ─── A pessoa e a loja ───────────────────────────────────────────────────────

export type Contrato = 'clt' | 'experiencia' | 'intermitente';

export interface ExperienciaDela {
  /** O último dia de cada parte: o 45º e o 90º. */
  fim1: string;
  fim2: string;
  /** O contrato feito no Regem já traz as duas datas escritas: sem resposta no 45º dia, ele segue até o 90º. */
  renovaSozinha: boolean;
  /** A loja anotou a renovação, ou informou a pessoa quando ela já estava na segunda parte. */
  renovada: boolean;
  /** O fim em que a loja disse que encerra, e o fim em que disse que a pessoa fica. */
  encerraEm: string | null;
  ficaDepoisDe: string | null;
}

/** O que já foi feito da rescisão: só os dias, e se o comprovante está guardado. */
export interface PassosDaRescisao {
  contaEm: string | null;
  pagoEm: string | null;
  comComprovante: boolean;
  exameEm: string | null;
  papeisEm: string | null;
}
export const NADA_FEITO: PassosDaRescisao = { contaEm: null, pagoEm: null, comComprovante: false, exameEm: null, papeisEm: null };

export interface PessoaDosPrazos {
  id: string;
  nome: string;
  funcao: string;
  /** Nulo: a loja ainda não disse, e pelo cadastro não dá para saber. */
  contrato: Contrato | null;
  admissao: string | null;
  /** Centavos. Só chega a quem pode ver valores. */
  salario: number | null;
  experiencia: ExperienciaDela | null;
  ultimasFerias: string | null;
  /** A loja confirmou que ela ainda não tirou férias. */
  nuncaTirou: boolean;
  naEscala: readonly FeriasNaEscala[];
  /** O último dia de trabalho, do desligamento registrado. */
  saiuEm: string | null;
  rescisao: PassosDaRescisao;
  /** Nula: a escala não diz quando ela folga. */
  folgas: Folgas | null;
  afastamentos: readonly Periodo[];
  licenca: { dia: string; certa: boolean; anotadaEm: string } | null;
  protegidaAte: string | null;
  piso: { centavos: number; desde: string } | null;
}

export interface LojaDosPrazos {
  id: string | null;
  nome: string;
  /** O dia da loja (V46). */
  hoje: string;
  /** Dia → nome do feriado: do país, do estado e da cidade. */
  feriados: ReadonlyMap<string, string>;
  /** Os que o banco da cidade não abre. */
  feriadosDaCidade: readonly string[];
}

export interface ConvencaoDosPrazos {
  id: string;
  nome: string;
  dataBase: DataBase | null;
  /** O dia em que foi guardada: a data-base de antes disso não é cobrada. */
  desde: string;
  /** Os nomes das lojas que a seguem, e quantas a empresa tem. */
  lojas: readonly string[];
  lojasDaEmpresa: number;
}

/** O que já foi respondido: as chaves resolvidas e as adiadas, com o dia. */
export interface Respostas {
  resolvidos: ReadonlySet<string>;
  adiados: ReadonlyMap<string, string>;
}
export const SEM_RESPOSTAS: Respostas = { resolvidos: new Set(), adiados: new Map() };

export interface RegrasDaLista extends Respostas {
  /** Quem pediu pode ver salário e piso? */
  comValores: boolean;
  /** Com quantos dias somados o afastamento entra na lista (o ajuste da loja). */
  afastamentoCom: number;
}

// ─── A linha ─────────────────────────────────────────────────────────────────

export interface LinhaDoPrazo {
  /** Estável: o mesmo prazo da mesma pessoa. */
  id: string;
  /** Deste prazo, desta vez: o "já fiz" de um ano não vale para o seguinte. */
  chave: string;
  tipo: TipoDePrazo;
  grupo: GrupoDePrazo;
  colaboradorId: string | null;
  unidadeId: string | null;
  quem: string;
  meta: string;
  titulo: string;
  sub: string;
  /** "13 de 15 dias". */
  marca: string | null;
  /** A data da lei. */
  data: string | null;
  /** O último dia seguro. */
  seguro: string | null;
  situacao: SituacaoDoPrazo;
  adiadoAte: string | null;
  /** O dia pedido em "Lembrar depois", quando ele já chegou: é hora de falar de novo. */
  lembrarEm: string | null;
}

/**
 * A situação de um prazo, a única régua: conta do último dia seguro, e sem ele, da data da lei. Falta de dado não vira data inventada nem
 * "em dia".
 */
export function situacaoDoPrazo(l: { semDado: boolean; data: string | null; seguro: string | null }, hoje: string): SituacaoDoPrazo {
  const dia = l.seguro ?? l.data;
  if (l.semDado || !dia) return 'falta';
  const falta = diasEntre(hoje, dia);
  if (falta < 0) return 'passou';
  return falta <= CHEGANDO ? 'chegando' : 'emdia';
}

interface Rascunho {
  id: string;
  chave: string;
  tipo: TipoDePrazo;
  titulo: string;
  sub: string;
  data: string | null;
  seguro: string | null;
  marca?: string;
  semDado?: boolean;
}

// ─── O que falta saber ───────────────────────────────────────────────────────

export type DadoQueFalta = 'admissao' | 'contrato' | 'salario' | 'ultimas_ferias';
const NOME_DO_DADO: Record<DadoQueFalta, string> = {
  admissao: 'o dia da admissão', contrato: 'o tipo do contrato', salario: 'o salário', ultimas_ferias: 'o dia das últimas férias',
};

/** As férias em aberto, quando dá para contar: quem é CLT e tem o dia da admissão. */
export const feriasDaPessoa = (p: PessoaDosPrazos, hoje: string): FeriasEmAberto | null =>
  p.admissao && p.contrato !== 'intermitente' ? feriasEmAberto({ admissao: p.admissao, ultimasFerias: p.ultimasFerias, naEscala: p.naEscala }, hoje) : null;

/** Quem já teria perdido um limite e não informou nenhuma férias: quase sempre falta o dado, e não as férias. */
const faltamAsUltimas = (p: PessoaDosPrazos, f: FeriasEmAberto | null, hoje: string): boolean =>
  f !== null && !p.ultimasFerias && !p.nuncaTirou && f.limite < hoje;

export function oQueFalta(p: PessoaDosPrazos, comValores: boolean, hoje: string): DadoQueFalta[] {
  const r: DadoQueFalta[] = [];
  if (!p.admissao) r.push('admissao');
  else if (!p.contrato) r.push('contrato');
  if (faltamAsUltimas(p, feriasDaPessoa(p, hoje), hoje)) r.push('ultimas_ferias');
  // O salário é com o presidente: ao gerente, a linha não diz nem que ele falta. O do intermitente é por hora, e mora no contrato dele.
  if (comValores && p.salario === null && p.contrato !== 'intermitente') r.push('salario');
  return r;
}
/** "o dia da admissão e o salário". */
export const oQueFaltaEscrito = (d: readonly DadoQueFalta[]): string => nomes(d.map((x) => NOME_DO_DADO[x]), d.length);

function semIsso(d: readonly DadoQueFalta[]): string {
  if (d.includes('admissao') || d.includes('contrato')) return 'Sem isso, nenhum prazo aparece';
  if (d.includes('ultimas_ferias')) return 'Sem isso, o prazo das férias não aparece';
  return 'Sem isso, não dá para comparar com o piso';
}

// ─── Cada prazo ──────────────────────────────────────────────────────────────

/** As chaves que o histórico guarda: deste prazo, desta vez. */
export const chaveDaExperiencia = (id: string, fim: string): string => `exper:${id}:${fim}`;
export const chaveDaRescisao = (id: string, saiuEm: string): string => `rescisao:${id}:${saiuEm}`;

/** Em que parte da experiência a pessoa está hoje, e o último dia dela. */
export function parteDaExperiencia(e: ExperienciaDela, hoje: string): { parte: 1 | 2; fim: string } {
  return e.renovada || (e.renovaSozinha && hoje > e.fim1) ? { parte: 2, fim: e.fim2 } : { parte: 1, fim: e.fim1 };
}

function experiencia(p: PessoaDosPrazos, hoje: string): Rascunho | null {
  const e = p.experiencia;
  if (!e) return null;
  const { parte, fim } = parteDaExperiencia(e, hoje);
  if (e.ficaDepoisDe === fim) return null;
  const linha = { id: `exper_${p.id}`, chave: chaveDaExperiencia(p.id, fim), tipo: 'exper' as const, data: fim };
  if (e.encerraEm === fim)
    return hoje > somarDias(fim, FICA_NA_LISTA)
      ? null
      : {
          ...linha, seguro: fim, titulo: 'Experiência: encerrar no dia',
          sub: hoje > fim ? 'Sem a saída registrada, virou contrato normal' : 'Falta registrar o desligamento',
        };
  const seguro = decidirAExperienciaAte(fim);
  if (hoje <= fim)
    return parte === 1
      ? { ...linha, seguro, titulo: 'Experiência: renovar ou encerrar', sub: 'Completa 45 dias' }
      : { ...linha, seguro, titulo: 'Experiência: fica ou encerra', sub: 'Completa 90 dias' };
  // Passou do 45º dia sem ninguém dizer se renovou: a resposta ainda muda a data (o 90º). Depois dela, já é contrato normal de todo jeito.
  return parte === 1 && hoje <= e.fim2
    ? { ...linha, seguro, titulo: 'Experiência: os 45 dias passaram', sub: 'Renovou a tempo? Sem o papel, virou contrato normal' }
    : null;
}

/** O que ainda falta para fechar a rescisão. Vazio: tudo feito. `comExame` = falso: o exame de saída é avisado em outro lugar. */
export function faltaNaRescisao(r: PassosDaRescisao, comExame = true): string[] {
  const falta: string[] = [];
  if (!r.pagoEm) falta.push('pagar');
  else if (!r.comComprovante) falta.push('o comprovante');
  if (comExame && !r.exameEm) falta.push('o exame de saída');
  if (!r.papeisEm) falta.push('entregar os papéis');
  return falta;
}

function rescisao(p: PessoaDosPrazos, saiuEm: string, loja: LojaDosPrazos): Rascunho | null {
  const falta = faltaNaRescisao(p.rescisao);
  const { prazo, seguro } = prazoDaRescisao(saiuEm, loja.feriadosDaCidade);
  const comecou = Object.values(p.rescisao).some(Boolean);
  // Uma saída antiga em que ninguém mexeu por aqui foi resolvida fora: não é cobrada. A que começou, só sai pronta.
  if (!falta.length || (!comecou && loja.hoje > somarDias(prazo, FICA_NA_LISTA))) return null;
  return {
    id: `rescisao_${p.id}`, chave: chaveDaRescisao(p.id, saiuEm), tipo: 'rescisao', data: prazo, seguro,
    titulo: p.rescisao.pagoEm ? `Rescisão: falta ${nomes(falta, falta.length)}` : 'Pagar a rescisão e entregar os papéis',
    sub: '10 dias depois da saída',
  };
}

/** O dia em que os afastamentos, em ordem, somaram tantos dias. */
function diaEmQueSomou(quais: readonly Periodo[], dias: number): string | null {
  let falta = dias;
  for (const p of quais) {
    if (p.dias >= falta) return somarDias(p.primeiroDia, falta - 1);
    falta -= p.dias;
  }
  return null;
}

function afastamento(p: PessoaDosPrazos, hoje: string, com: number): Rascunho | null {
  const s = afastamentosDeHoje(p.afastamentos, hoje);
  if (!s || s.dias < com) return null;
  const passou = s.dias > DIAS_DA_EMPRESA;
  const faltam = DIAS_DA_EMPRESA + 1 - s.dias;
  return {
    id: `afasta_${p.id}`, chave: `afasta:${p.id}:${s.quais[s.quais.length - 1].primeiroDia}:${s.dias}`, tipo: 'afasta',
    titulo: s.quais.length > 1 ? `${s.quais.length} afastamentos somam ${s.dias} dias` : `Afastamento de ${s.dias} dias`,
    sub: passou
      ? 'Do 16º dia em diante, é com a Previdência'
      : `Mais ${plural(faltam, 'dia', 'dias')} até aqui ${faltam === 1 ? 'chega' : 'chegam'} ao 16º`,
    marca: `${s.dias} de ${DIAS_DA_EMPRESA} dias`,
    data: s.ate, seguro: passou ? diaEmQueSomou(s.quais, DIAS_DA_EMPRESA) : null,
  };
}

function licenca(p: PessoaDosPrazos, hoje: string): Rascunho | null {
  if (!p.licenca) return null;
  const { dia, certa, anotadaEm } = p.licenca;
  const l = licencaDoPai(dia);
  const linha = { id: `pai_${p.id}`, chave: `pai:${p.id}:${dia}`, tipo: 'pai' as const, data: l.inicio };
  if (!certa && hoje > dia)
    return hoje > somarDias(l.fim, FICA_NA_LISTA)
      ? null
      : { ...linha, chave: `${linha.chave}:nasceu`, seguro: null, titulo: 'Licença do pai: anotar o dia do nascimento', sub: 'A data prevista já passou' };
  if (hoje > l.fim) return null;
  // Quem soube em cima da hora não perdeu o dia seguro: ele nunca é antes do dia em que a loja anotou.
  const cobrir = anotadaEm > l.cobrirAte ? anotadaEm : l.cobrirAte;
  return {
    ...linha, seguro: cobrir < l.inicio ? cobrir : l.inicio, titulo: 'Licença do pai: cobrir os turnos',
    sub: `${certa ? 'Data certa' : 'Data prevista'}, ${l.dias} dias`,
  };
}

function piso(p: PessoaDosPrazos, loja: LojaDosPrazos): Rascunho | null {
  if (p.salario === null || !p.piso || p.contrato === 'intermitente') return null;
  const folha = proximoPagamento(loja.hoje, loja.feriadosDaCidade);
  if (!abaixoDoPiso({ salario: p.salario, piso: p.piso.centavos, pisoDesde: p.piso.desde, admissao: p.admissao, ate: folha.doMes })) return null;
  return {
    id: `piso_${p.id}`, chave: `piso:${p.id}:${p.piso.desde}`, tipo: 'piso', titulo: 'Salário abaixo do piso',
    sub: `Corrigir no pagamento de ${mesEscrito(folha.doMes)}`, data: folha.dia, seguro: folha.seguro,
  };
}

function ferias(p: PessoaDosPrazos, loja: LojaDosPrazos): Rascunho[] {
  const { hoje } = loja;
  const f = feriasDaPessoa(p, hoje);
  if (!f) return [];
  const r: Rascunho[] = [];
  if (f.completo && f.semData > 0 && !faltamAsUltimas(p, f, hoje)) {
    const papel = prazoDoPapel(f, { folgas: p.folgas, feriados: loja.feriados, nome: primeiroNome(p.nome) });
    // Sem a folga na escala, a data não é inventada. Se nem no melhor caso dá mais tempo, já passou de todo jeito.
    const seguro = papel.ultimos?.papel ?? (papel.papelNoMaximo < hoje ? papel.papelNoMaximo : null);
    r.push({
      id: `ferias_${p.id}`, chave: `ferias:${p.id}:${f.inicio}`, tipo: 'ferias', data: f.limite, seguro, semDado: seguro === null,
      titulo: seguro ? 'Férias: entregar o papel do aviso' : 'Férias: falta a folga na Escala',
      sub: f.partes.length ? `Faltam ${plural(f.semData, 'dia', 'dias')} sem data` : 'Limite para terminar as férias',
    });
  }
  for (const m of p.naEscala) {
    const d = datasDasFerias(m.comeca, diasDas(m), loja.feriadosDaCidade);
    const nome = m.combinada ? 'Férias combinadas' : 'Férias na Escala';
    if (hoje < m.comeca)
      r.push({
        id: `papel_${m.id}`, chave: `papel:${m.id}:${m.comeca}`, tipo: 'papel', titulo: `${nome}: entregar o papel`,
        sub: `Começam em ${diaBr(m.comeca)}`, data: m.comeca, seguro: d.papel,
      });
    if (hoje <= (m.combinada ? m.termina : m.comeca))
      r.push({
        id: `pagar_${m.id}`, chave: `pagar:${m.id}:${m.comeca}`, tipo: 'pagar', titulo: `${nome}: pagar`,
        sub: 'Até 2 dias antes do primeiro dia', data: somarDias(m.comeca, -2), seguro: d.pagar,
      });
  }
  return r;
}

// ─── A lista ─────────────────────────────────────────────────────────────────

/** Todos os prazos de uma pessoa, hoje. Quem já saiu só tem a rescisão. */
export function linhasDaPessoa(p: PessoaDosPrazos, loja: LojaDosPrazos, regras: RegrasDaLista): LinhaDoPrazo[] {
  const { hoje } = loja;
  const rascunhos: Array<Rascunho | null> = [];
  if (p.saiuEm) rascunhos.push(rescisao(p, p.saiuEm, loja));
  else {
    const falta = oQueFalta(p, regras.comValores, hoje);
    if (falta.length)
      rascunhos.push({
        id: `falta_${p.id}`, chave: `falta:${p.id}`, tipo: 'falta', titulo: `Falta ${oQueFaltaEscrito(falta)}`, sub: semIsso(falta), data: null, seguro: null, semDado: true,
      });
    rascunhos.push(experiencia(p, hoje), afastamento(p, hoje, regras.afastamentoCom), licenca(p, hoje), regras.comValores ? piso(p, loja) : null, ...ferias(p, loja));
  }
  const meta = [p.funcao, loja.nome].filter(Boolean).join(' · ');
  return rascunhos
    .filter((r): r is Rascunho => r !== null && !regras.resolvidos.has(r.chave))
    .map((r) => fechar(r, { colaboradorId: p.id, unidadeId: loja.id, quem: p.nome, meta }, hoje, regras));
}

/** Em quais lojas a convenção vale, como a pessoa lê. */
export function ondeVale(c: Pick<ConvencaoDosPrazos, 'lojas' | 'lojasDaEmpresa'>): string {
  if (!c.lojas.length) return 'Nenhuma loja ainda';
  if (c.lojas.length < c.lojasDaEmpresa) return nomes(c.lojas);
  return c.lojas.length === 1 ? c.lojas[0] : c.lojas.length === 2 ? 'As duas lojas' : 'Todas as lojas';
}

/** O reajuste que a loja ainda não respondeu: o primeiro depois do dia em que a convenção foi guardada. */
export function linhaDaConvencao(c: ConvencaoDosPrazos, hoje: string, regras: RegrasDaLista): LinhaDoPrazo | null {
  if (!c.dataBase || !c.lojas.length) return null;
  const chaveDe = (dia: string): string => `base:${c.id}:${dia}`;
  let base = proximaDataBase(c.dataBase, c.desde);
  while (regras.resolvidos.has(chaveDe(base))) base = proximaDataBase(c.dataBase, base);
  const passou = hoje >= base;
  return fechar(
    {
      id: `base_${c.id}`, chave: chaveDe(base), tipo: 'base', data: base, seguro: passou ? base : margemDaDataBase(base),
      titulo: passou ? 'Reajuste da equipe: conferir a folha' : 'Reajuste da equipe (data-base)',
      sub: 'Índice e piso novos',
    },
    { colaboradorId: null, unidadeId: null, quem: c.nome, meta: ondeVale(c) },
    hoje,
    regras,
  );
}

function fechar(r: Rascunho, de: Pick<LinhaDoPrazo, 'colaboradorId' | 'unidadeId' | 'quem' | 'meta'>, hoje: string, regras: Respostas): LinhaDoPrazo {
  const adiado = regras.adiados.get(r.chave) ?? null;
  return {
    id: r.id, chave: r.chave, tipo: r.tipo, grupo: GRUPO_DO_TIPO[r.tipo], ...de, titulo: r.titulo, sub: r.sub, marca: r.marca ?? null,
    data: r.data, seguro: r.seguro, situacao: situacaoDoPrazo({ semDado: r.semDado === true, data: r.data, seguro: r.seguro }, hoje),
    adiadoAte: adiado && adiado > hoje ? adiado : null, lembrarEm: adiado && adiado <= hoje ? adiado : null,
  };
}

const ordemDa = (s: SituacaoDoPrazo): number => SITUACOES.indexOf(s);
/** Do que pede a pessoa agora ao que está em dia; no mesmo ponto, pela data; e o desempate é sempre o mesmo (V168). */
export const naOrdem = (l: readonly LinhaDoPrazo[]): LinhaDoPrazo[] =>
  [...l].sort(
    (a, b) =>
      ordemDa(a.situacao) - ordemDa(b.situacao) ||
      (a.seguro ?? a.data ?? '').localeCompare(b.seguro ?? b.data ?? '') ||
      a.quem.localeCompare(b.quem, 'pt-BR') ||
      a.id.localeCompare(b.id),
  );

/** Este prazo pede a pessoa agora: o último dia seguro é em até 2 dias, ou já passou. O adiado só volta no dia marcado. */
export const pedeAgora = (l: Pick<LinhaDoPrazo, 'situacao' | 'seguro' | 'adiadoAte'>, hoje: string): boolean =>
  l.situacao !== 'falta' && l.seguro !== null && !l.adiadoAte && diasEntre(hoje, l.seguro) <= PEDE;

/** "experiência: renovar ou encerrar, hoje." · "férias: entregar o papel do aviso. O dia seguro passou há 20 dias." */
export function frasePedindo(l: Pick<LinhaDoPrazo, 'titulo' | 'situacao' | 'seguro'>, hoje: string): string {
  const titulo = l.titulo.charAt(0).toLowerCase() + l.titulo.slice(1);
  const quando = quantoFalta(l.seguro ?? hoje, hoje);
  return l.situacao === 'passou' ? `${titulo}. O dia seguro passou ${quando}.` : `${titulo}, ${quando}.`;
}

// ─── O recorte ───────────────────────────────────────────────────────────────

export interface FiltroDosPrazos {
  situacao: SituacaoDoPrazo | null;
  grupo: GrupoDePrazo | null;
  loja: string | null;
  busca: string;
}
export type ContagemDosPrazos = Record<'todos' | SituacaoDoPrazo, number>;

const semAcento = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** As linhas do filtro, e quantas há em cada situação com os outros filtros aplicados. A linha sem loja (a convenção, quem ainda não tem loja) vale em qualquer uma. */
export function recortar(todas: readonly LinhaDoPrazo[], f: FiltroDosPrazos): { linhas: LinhaDoPrazo[]; contagem: ContagemDosPrazos } {
  const busca = semAcento(f.busca.trim());
  const base = naOrdem(
    todas.filter(
      (l) =>
        (!f.grupo || l.grupo === f.grupo) &&
        (!f.loja || !l.unidadeId || l.unidadeId === f.loja) &&
        (!busca || semAcento(`${l.quem} ${l.meta} ${l.titulo}`).includes(busca)),
    ),
  );
  const contagem: ContagemDosPrazos = { todos: base.length, passou: 0, chegando: 0, falta: 0, emdia: 0 };
  for (const l of base) contagem[l.situacao]++;
  return { linhas: f.situacao ? base.filter((l) => l.situacao === f.situacao) : base, contagem };
}
