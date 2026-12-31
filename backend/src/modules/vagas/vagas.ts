import { BadRequestException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { telefoneCadastro } from '../../common/telefone-chave';
import { PEDE_SAIDA } from '../../common/consentimento-marketing';
import { telefoneValido } from '../../common/validadores-br';
import { exigirBooleano } from '../../common/exigir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VAGAS E CANDIDATOS (F1, mig 389 — plano aprovado pelo dono em 10/11/2026).
// As regras puras ficam aqui, fora do serviço: o que a página aceita, como a ficha do candidato é lida e conferida, o
// código público da página e o protocolo. A tela (`frontend/src/lib/vagas-ficha.ts`) confere as mesmas regras para avisar
// antes de enviar; quem decide é o servidor.

// ── listas fechadas (o que a tela oferece; qualquer outro valor é recusado) ──────────────────────────────────────────
export const SETORES = ['chapa', 'fritadeira', 'montagem', 'producao', 'atendimento', 'delivery', 'nenhum'] as const;
export const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] as const;
export const TEMPOS = ['ate6m', '6m1a', '1a2a', '2a'] as const;
export const VINCULOS = ['carteira', 'informal'] as const;
export const CARGOS = ['lider_turno', 'supervisor', 'gerente', 'outro'] as const;
export const EQUIPES = ['ate5', '6a15', '16'] as const;
export const GRAU_ATUAL = ['fundamental', 'medio', 'eja', 'tecnico', 'faculdade', 'pos'] as const;
export const GRAU_FINAL = ['fund_inc', 'fund', 'medio_inc', 'medio', 'tecnico', 'sup_inc', 'superior'] as const;
export const TURNOS_ESTUDO = ['manha', 'tarde', 'noite', 'ead'] as const;
export const MEIOS = ['publico', 'uber', 'pe', 'bike', 'proprio'] as const;
export const UBER_MOTIVOS = ['sem_onibus', 'madrugada', 'rapido', 'seguranca', 'outro'] as const;
export const COMECA = ['imediato', '15d', '30d', 'aviso'] as const;
// CI-14: o sexo saiu da ficha (a lista SEXOS também); o formulário antigo que ainda mande o campo tem ele ignorado.
export const ORIGENS_DECLARADAS = ['qr_loja', 'instagram', 'whatsapp', 'indicacao', 'outro'] as const;
export const SITUACOES = ['pre_entrevista', 'novo', 'analise', 'entrevista', 'aprovado', 'contratado', 'banco', 'reprovado'] as const;
export type Situacao = (typeof SITUACOES)[number];
/**
 * As situações que a mão NÃO põe pelo "mudar a situação" (V169): "Em pré-entrevista" é da conversa no WhatsApp; "Aprovado" e
 * "Não seguiu" só saem da DECISÃO com o PIN (`decisao/`); "Contratado" só do "Contratar".
 */
export const SITUACOES_SO_POR_OUTRA_PORTA = ['pre_entrevista', 'aprovado', 'reprovado', 'contratado'] as const;
/** A versão do aceite do banco de talentos na ficha da página (CI-14: caixa separada, desmarcada). */
export const VERSAO_BANCO_FICHA = 'banco-ficha-v1';
/** O banco de talentos guarda a ficha por 12 meses a partir do aceite. */
export const MESES_DO_BANCO = 12;
/**
 * CI-14: a ficha da página não pede mais nascimento, sexo, CEP nem o endereço (só o bairro). O formulário antigo guardado no
 * celular ainda pode mandar estes campos: são IGNORADOS (anotados no log), nunca recusados.
 */
export const CAMPOS_QUE_A_FICHA_NAO_PEDE = ['nascimento', 'sexo', 'cep', 'rua', 'numero', 'complemento', 'cidade'] as const;
export const ESCALAS = ['12x36', '5x2'] as const;

// As perguntas extras que a loja liga e desliga (Página de vagas › Perguntas extras). Todas nascem ligadas.
export const PERGUNTAS_EXTRAS = ['cnh', 'feriados', 'ja_trabalhou', 'indicacao', 'sobre'] as const;
export type PerguntaExtra = (typeof PERGUNTAS_EXTRAS)[number];

// Versões dos textos que o candidato aceita (guardadas na ficha). Mudou o texto → nova versão.
export const VERSAO_GUARDA = 'guarda-v1';
export const VERSAO_COMUNICACAO = 'comunicacao-v1';

// ── a página de vagas ──────────────────────────────────────────────────────────────────────────────────────────────
export interface FuncaoDaPagina {
  codigo: string;
  nome: string;
  salario: string;
  lideranca: boolean;
  aberta: boolean;
}
export interface HorarioDaPagina {
  ativa: boolean;
  inicio: string;
  fim: string;
}
export interface HorariosDaPagina {
  '12x36': HorarioDaPagina;
  '5x2': HorarioDaPagina;
  horista: HorarioDaPagina & { dias: string[] };
}
export interface PaginaDeVagas {
  ligada: boolean;
  titulo: string;
  frase: string;
  funcoes: FuncaoDaPagina[];
  beneficios: string[];
  vagaFixa: boolean;
  horista: boolean;
  horarios: HorariosDaPagina;
  idadeMinima: number;
  guardaMeses: number;
  perguntas: Record<PerguntaExtra, boolean>;
  corPrincipal: string | null;
  corDestaque: string | null;
}

/** A página de uma loja que ainda não salvou nada: desligada, com as funções comuns de food service e os horários do
 *  piloto (12x36 das 15h às 3h; 5x2 e horista das 19h às 3h — dono, 10/11/2026). A loja ajusta antes de ligar. */
export function paginaPadrao(): PaginaDeVagas {
  return {
    ligada: false,
    titulo: 'Venha fazer parte do nosso time!',
    frase: 'Vagas fixas, escalas e horistas.',
    funcoes: [
      { codigo: 'chapeiro', nome: 'Chapeiro(a)', salario: '', lideranca: false, aberta: true },
      { codigo: 'auxiliar', nome: 'Auxiliar de cozinha', salario: 'Salário mínimo / piso da categoria', lideranca: false, aberta: true },
      { codigo: 'atendimento', nome: 'Atendimento', salario: '', lideranca: false, aberta: true },
      { codigo: 'supervisao', nome: 'Supervisor(a) de cozinha', salario: '', lideranca: true, aberta: true },
      { codigo: 'gerencia', nome: 'Gerência', salario: '', lideranca: true, aberta: true },
    ],
    beneficios: [],
    vagaFixa: true,
    horista: true,
    horarios: {
      '12x36': { ativa: true, inicio: '15:00', fim: '03:00' },
      '5x2': { ativa: true, inicio: '19:00', fim: '03:00' },
      horista: { ativa: true, inicio: '19:00', fim: '03:00', dias: ['sex', 'sab', 'dom'] },
    },
    idadeMinima: 18,
    guardaMeses: 12,
    perguntas: { cnh: true, feriados: true, ja_trabalhou: true, indicacao: true, sobre: true },
    corPrincipal: null,
    corDestaque: null,
  };
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const COR = /^#[0-9a-fA-F]{6}$/;
const CODIGO_FUNCAO = /^[a-z0-9_]{2,30}$/;

const texto = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ehObjeto = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const recusar = (message: string, campo?: string): never => {
  throw new BadRequestException({ message, code: 'VAGAS_INVALIDO', campo: campo ?? null });
};

function lerHorario(v: unknown, atual: HorarioDaPagina, nome: string): HorarioDaPagina {
  if (v === undefined) return atual;
  if (!ehObjeto(v)) recusar(`Horário da ${nome}: formato inválido.`, 'horarios');
  const o = v as Record<string, any>;
  const inicio = o.inicio === undefined ? atual.inicio : String(o.inicio);
  const fim = o.fim === undefined ? atual.fim : String(o.fim);
  if (!HORA.test(inicio) || !HORA.test(fim)) recusar(`Horário da ${nome}: use HH:MM (ex.: 19:00).`, 'horarios');
  return { ativa: o.ativa === undefined ? atual.ativa : exigirBooleano(o.ativa, `${nome}.ativa`), inicio, fim };
}

/**
 * Lê o que a tela manda salvar na Página de vagas. O que não vem fica como está (V16); liga/desliga só com booleano de
 * verdade (V15). Ligar exige o mínimo para a página fazer sentido: uma função aberta e um tipo de vaga com horário.
 */
export function lerPagina(dto: unknown, atual: PaginaDeVagas): PaginaDeVagas {
  if (!ehObjeto(dto)) recusar('Ajustes da página: formato inválido.');
  const d = dto as Record<string, any>;
  const p: PaginaDeVagas = JSON.parse(JSON.stringify(atual));
  if (d.ligada !== undefined) p.ligada = exigirBooleano(d.ligada, 'ligada');
  if (d.titulo !== undefined) p.titulo = texto(d.titulo, 80);
  if (d.frase !== undefined) p.frase = texto(d.frase, 160);
  if (d.funcoes !== undefined) {
    if (!Array.isArray(d.funcoes) || d.funcoes.length > 20) recusar('Funções: mande uma lista de até 20.', 'funcoes');
    const vistos = new Set<string>();
    p.funcoes = (d.funcoes as any[]).map((f, i) => {
      if (!ehObjeto(f)) recusar(`Função ${i + 1}: formato inválido.`, 'funcoes');
      const nome = texto(f.nome, 60);
      if (!nome) recusar(`Função ${i + 1}: escreva o nome.`, 'funcoes');
      const codigo = String(f.codigo ?? '').trim() || slug(nome).replace(/-/g, '_').slice(0, 30);
      if (!CODIGO_FUNCAO.test(codigo)) recusar(`Função "${nome}": código inválido.`, 'funcoes');
      if (vistos.has(codigo)) recusar(`Função "${nome}" repetida.`, 'funcoes');
      vistos.add(codigo);
      return {
        codigo,
        nome,
        salario: texto(f.salario, 60),
        lideranca: f.lideranca === undefined ? false : exigirBooleano(f.lideranca, `funcoes[${i}].lideranca`),
        aberta: f.aberta === undefined ? true : exigirBooleano(f.aberta, `funcoes[${i}].aberta`),
      };
    });
  }
  if (d.beneficios !== undefined) {
    if (!Array.isArray(d.beneficios) || d.beneficios.length > 10) recusar('Benefícios: mande uma lista de até 10.', 'beneficios');
    p.beneficios = (d.beneficios as any[]).map((b) => texto(b, 120)).filter(Boolean);
  }
  if (d.vagaFixa !== undefined) p.vagaFixa = exigirBooleano(d.vagaFixa, 'vagaFixa');
  if (d.horista !== undefined) p.horista = exigirBooleano(d.horista, 'horista');
  if (d.horarios !== undefined) {
    if (!ehObjeto(d.horarios)) recusar('Horários: formato inválido.', 'horarios');
    const h = d.horarios as Record<string, any>;
    p.horarios['12x36'] = lerHorario(h['12x36'], p.horarios['12x36'], 'escala 12x36');
    p.horarios['5x2'] = lerHorario(h['5x2'], p.horarios['5x2'], 'escala 5x2');
    const hor = lerHorario(h.horista, p.horarios.horista, 'vaga de horista');
    let dias = p.horarios.horista.dias;
    if (h.horista && (h.horista as any).dias !== undefined) {
      const ds = (h.horista as any).dias;
      if (!Array.isArray(ds) || ds.some((x: any) => !(DIAS as readonly string[]).includes(x)))
        recusar('Dias do horista: use seg, ter, qua, qui, sex, sab, dom.', 'horarios');
      dias = DIAS.filter((x) => ds.includes(x));
    }
    p.horarios.horista = { ...hor, dias };
  }
  if (d.idadeMinima !== undefined) {
    const n = Number(d.idadeMinima);
    if (!Number.isInteger(n) || n < 14 || n > 24) recusar('Idade mínima: entre 14 e 24 anos.', 'idadeMinima');
    p.idadeMinima = n;
  }
  if (d.guardaMeses !== undefined) {
    const n = Number(d.guardaMeses);
    if (![6, 12, 24].includes(n)) recusar('Guardar fichas: 6, 12 ou 24 meses.', 'guardaMeses');
    p.guardaMeses = n;
  }
  if (d.perguntas !== undefined) {
    if (!ehObjeto(d.perguntas)) recusar('Perguntas extras: formato inválido.', 'perguntas');
    for (const [k, v] of Object.entries(d.perguntas as Record<string, unknown>)) {
      if (!(PERGUNTAS_EXTRAS as readonly string[]).includes(k)) recusar(`Pergunta extra "${k}" não existe.`, 'perguntas');
      p.perguntas[k as PerguntaExtra] = exigirBooleano(v, `perguntas.${k}`);
    }
  }
  for (const campo of ['corPrincipal', 'corDestaque'] as const) {
    if (d[campo] === undefined) continue;
    const v = d[campo] === null || d[campo] === '' ? null : String(d[campo]);
    if (v !== null && !COR.test(v)) recusar('Cor: use o formato #RRGGBB.', campo);
    p[campo] = v ? v.toUpperCase() : null;
  }
  if (p.ligada) {
    if (!p.funcoes.some((f) => f.aberta)) recusar('Para ligar a página, deixe pelo menos uma função aberta.', 'funcoes');
    if (!temTipoDeVaga(p)) recusar('Para ligar a página, deixe um tipo de vaga com horário (fixa ou horista).', 'horarios');
  }
  return p;
}

/** A página só vai ao ar com um tipo de vaga que tenha horário. */
export function temTipoDeVaga(p: PaginaDeVagas): boolean {
  const fixaOk = p.vagaFixa && (p.horarios['12x36'].ativa || p.horarios['5x2'].ativa);
  return fixaOk || (p.horista && p.horarios.horista.ativa && p.horarios.horista.dias.length > 0);
}

/** A página como a tela da loja e o servidor guardam, lida da linha do banco (o que faltar vem do padrão). */
export function paginaDaLinha(l: Record<string, any> | undefined | null): PaginaDeVagas {
  const p = paginaPadrao();
  if (!l) return p;
  const h = ehObjeto(l.horarios) ? l.horarios : {};
  const mesclar = (base: HorarioDaPagina, v: any): HorarioDaPagina =>
    ehObjeto(v)
      ? { ativa: v.ativa !== false, inicio: HORA.test(String(v.inicio)) ? String(v.inicio) : base.inicio, fim: HORA.test(String(v.fim)) ? String(v.fim) : base.fim }
      : base;
  return {
    ligada: l.ligada === true,
    titulo: l.titulo ?? p.titulo,
    frase: l.frase ?? p.frase,
    funcoes: Array.isArray(l.funcoes) ? l.funcoes : p.funcoes,
    beneficios: Array.isArray(l.beneficios) ? l.beneficios : p.beneficios,
    vagaFixa: l.vaga_fixa !== false,
    horista: l.horista !== false,
    horarios: {
      '12x36': mesclar(p.horarios['12x36'], h['12x36']),
      '5x2': mesclar(p.horarios['5x2'], h['5x2']),
      horista: {
        ...mesclar(p.horarios.horista, h.horista),
        dias: Array.isArray(h.horista?.dias) ? h.horista.dias.filter((x: any) => (DIAS as readonly string[]).includes(x)) : p.horarios.horista.dias,
      },
    },
    idadeMinima: Number(l.idade_minima ?? p.idadeMinima),
    guardaMeses: Number(l.guarda_meses ?? p.guardaMeses),
    perguntas: { ...p.perguntas, ...(ehObjeto(l.perguntas) ? l.perguntas : {}) },
    corPrincipal: l.cor_principal ?? null,
    corDestaque: l.cor_destaque ?? null,
  };
}

// ── os textos que o candidato aceita (a página pública mostra estes, para o texto e a versão andarem juntos) ─────────
export function termoDaGuarda(loja: string, meses: number): string {
  return `Concordo que ${loja} guarde estas informações por até ${meses} meses para seleção de vagas. Posso pedir para apagar quando quiser.`;
}
export function termoDaComunicacao(loja: string): { resumo: string; texto: string[] } {
  return {
    resumo: `Quero receber mensagens e e-mails de ${loja} no WhatsApp e no e-mail que informei: sobre a minha candidatura, novas vagas e novidades da loja.`,
    texto: [
      `Ao marcar esta opção, autorizo ${loja} a me enviar mensagens pelo WhatsApp e e-mails, nos contatos desta ficha, sobre: o andamento da minha candidatura (como convite para entrevista); novas vagas abertas na loja; e novidades e avisos da loja.`,
      'As mensagens podem vir da equipe da loja ou do atendimento automático dela. Posso cancelar quando quiser: respondendo SAIR no WhatsApp, pelo link no fim de cada e-mail ou pedindo à gerência. Cancelar não apaga a minha ficha.',
      'Esta autorização é opcional e não muda a análise da minha candidatura. Sem ela, a loja fala comigo só sobre esta candidatura.',
    ],
  };
}

// ── a ficha do candidato ───────────────────────────────────────────────────────────────────────────────────────────
export interface ExperienciaDaFicha {
  tipo: 'trabalho' | 'lideranca';
  empresa: string;
  funcao: string | null;
  cargo: string | null;
  equipe: string | null;
  tempo: string;
  vinculo: string;
  atual: boolean;
  descricao: string | null;
}
export interface CursoDaFicha {
  nome: string;
  onde: string;
  situacao: string;
}
export interface FichaLida {
  nome: string;
  /** "Você tem 18 anos ou mais?" (CI-14: no lugar da data de nascimento). */
  maiorDe18: boolean;
  telefone: string;
  email: string | null;
  funcoes: string[];
  setores: string[];
  tipoVaga: 'fixa' | 'horista' | 'tanto';
  escala: string | null;
  dias: string[];
  obsHorarios: string | null;
  experiencia: 'sim' | 'outra' | 'primeiro';
  liderou: boolean | null;
  experiencias: ExperienciaDaFicha[];
  estuda: boolean;
  grauEstudo: string;
  escola: string;
  turnoEstudo: string | null;
  cursosSituacao: 'fazendo' | 'fez' | 'nunca';
  cursos: CursoDaFicha[];
  /** Só o bairro (CI-14: sem CEP, rua, número nem cidade). */
  bairro: string;
  meios: string[];
  conducoes: number | null;
  uberMotivo: string | null;
  uberObs: string | null;
  valorIda: number | null;
  valorVolta: number | null;
  trabalhando: boolean;
  comeca: string;
  respostas: Record<string, string>;
  origemDeclarada: string | null;
  comunicacao: boolean;
  /** Quer ficar no banco de talentos por 12 meses (caixa separada, desmarcada — CI-14). */
  banco: boolean;
  /** Os campos que o formulário antigo mandou e a ficha não guarda mais (o serviço anota no log). */
  ignorados: string[];
}

const um =<T extends string>(v: unknown, lista: readonly T[], msg: string, campo: string): T => {
  const s = String(v ?? '');
  if (!(lista as readonly string[]).includes(s)) recusar(msg, campo);
  return s as T;
};
const varios = (v: unknown, lista: readonly string[], msg: string, campo: string, min = 1): string[] => {
  if (!Array.isArray(v)) recusar(msg, campo);
  const arr = [...new Set((v as unknown[]).map((x) => String(x)))];
  if (arr.length < min || arr.some((x) => !lista.includes(x))) recusar(msg, campo);
  return lista.filter((x) => arr.includes(x));
};
const simNao = (v: unknown, msg: string, campo: string): boolean => {
  if (v === true || v === 'sim') return true;
  if (v === false || v === 'nao') return false;
  return recusar(msg, campo);
};
const reais = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

/** Idade completa em `hoje` (YYYY-MM-DD) de quem nasceu em `nascimento` (YYYY-MM-DD). */
export function idadeEm(nascimento: string, hoje: string): number {
  const [an, mn, dn] = nascimento.split('-').map(Number);
  const [ah, mh, dh] = hoje.split('-').map(Number);
  let idade = ah - an;
  if (mh < mn || (mh === mn && dh < dn)) idade--;
  return idade;
}

/**
 * Lê e confere a ficha que a página pública manda. Tudo o que a tela pede é conferido de novo aqui (a tela só ajuda):
 * as funções têm de estar ABERTAS na página, a escala ativa e o consentimento da guarda marcado. Recusa com a primeira
 * falta, em português, com o campo.
 *
 * CI-14 (frente 1 da contratação): a ficha não pede idade, data de nascimento, sexo, CEP nem endereço — só "Você tem 18 anos
 * ou mais?" e o bairro. A idade mínima não barra mais o envio: quem tem menos de 18 manda a ficha e a DECISÃO trava a vaga
 * da noite (CI-17, `decisao/`). O formulário antigo guardado no celular ainda manda o nascimento: dele sai só o "18 ou mais",
 * e a data não é guardada.
 */
export function lerFicha(dto: unknown, pagina: PaginaDeVagas, hoje: string): FichaLida {
  if (!ehObjeto(dto)) recusar('Ficha: formato inválido.');
  const d = dto as Record<string, any>;
  const ignorados = CAMPOS_QUE_A_FICHA_NAO_PEDE.filter((k) => d[k] !== undefined && d[k] !== null && d[k] !== '');

  // 1 · você
  const nome = texto(d.nome, 120);
  if (nome.split(' ').filter(Boolean).length < 2) recusar('Escreva o nome e o sobrenome.', 'nome');
  let maiorDe18: boolean;
  const nascimentoAntigo = String(d.nascimento ?? '');
  if (d.maior_de_18 === undefined && /^\d{4}-\d{2}-\d{2}$/.test(nascimentoAntigo) && !Number.isNaN(Date.parse(`${nascimentoAntigo}T12:00:00Z`))) {
    // O formulário de antes do CI-14: a resposta sai da data, que não é guardada.
    maiorDe18 = idadeEm(nascimentoAntigo, hoje) >= 18;
  } else {
    maiorDe18 = simNao(d.maior_de_18, 'Responda se você tem 18 anos ou mais.', 'maior_de_18');
  }
  // Sem o 55 ANTES de conferir: "+55 21 9…" é o mesmo número (ERR-135) e o validador só aceita 10 ou 11 dígitos.
  const telefone = telefoneCadastro(d.whatsapp);
  if (!telefoneValido(telefone)) recusar('Digite o WhatsApp com DDD. Ex.: (21) 9XXXX-XXXX.', 'whatsapp');
  const email = texto(d.email, 160) || null;
  if (email && !/^\S+@\S+\.\S+$/.test(email)) recusar('Confira o e-mail (ou deixe em branco).', 'email');

  // 2 · a vaga
  const abertas = pagina.funcoes.filter((f) => f.aberta);
  const funcoes = varios(d.funcoes, abertas.map((f) => f.codigo), 'Escolha pelo menos uma das funções abertas.', 'funcoes');
  const setores = varios(d.setores, SETORES, 'Marque pelo menos um setor (ou "Ainda não tenho prática").', 'setores');
  if (setores.includes('nenhum') && setores.length > 1) recusar('"Ainda não tenho prática" vai sozinho.', 'setores');

  // 3 · horários (o horário sai da escala — dono, 10/11/2026)
  const tipoVaga = um(d.tipo, ['fixa', 'horista', 'tanto'] as const, 'Escolha o tipo de vaga.', 'tipo');
  if (tipoVaga !== 'horista' && !pagina.vagaFixa) recusar('Esta página não tem vaga fixa no momento.', 'tipo');
  if (tipoVaga !== 'fixa' && !pagina.horista) recusar('Esta página não tem vaga de horista no momento.', 'tipo');
  let escala: string | null = null;
  if (tipoVaga !== 'horista') {
    const ativas = ESCALAS.filter((e) => pagina.horarios[e].ativa);
    escala = um(d.escala, [...ativas, 'tanto'] as readonly string[], 'Escolha a escala.', 'escala');
  }
  let dias: string[] = [];
  if (tipoVaga !== 'fixa') dias = varios(d.dias, DIAS, 'Marque os dias em que você pode trabalhar.', 'dias');
  const obsHorarios = texto(d.obs_horarios, 200) || null;

  // 4 · experiência
  const experiencia = um(d.experiencia, ['sim', 'outra', 'primeiro'] as const, 'Responda sobre a sua experiência.', 'experiencia');
  const experiencias: ExperienciaDaFicha[] = [];
  if (experiencia !== 'primeiro') {
    const lista = Array.isArray(d.exps) ? d.exps : [];
    if (!lista.length || lista.length > 10) recusar('Conte pelo menos uma experiência (até 10).', 'exps');
    lista.forEach((x: any, i: number) => {
      const empresa = texto(x?.empresa, 120);
      const funcao = texto(x?.funcao, 80);
      if (!empresa || !funcao) recusar(`Experiência ${i + 1}: falta onde ou a função.`, 'exps');
      experiencias.push({
        tipo: 'trabalho',
        empresa,
        funcao,
        cargo: null,
        equipe: null,
        tempo: um(x?.tempo, TEMPOS, `Experiência ${i + 1}: falta por quanto tempo.`, 'exps'),
        vinculo: um(x?.vinculo, VINCULOS, `Experiência ${i + 1}: falta o vínculo (carteira ou informal).`, 'exps'),
        atual: x?.atual === true,
        descricao: texto(x?.descricao, 300) || null,
      });
    });
  }
  const liderancaMarcada = funcoes.some((c) => abertas.find((f) => f.codigo === c)?.lideranca);
  let liderou: boolean | null = null;
  if (liderancaMarcada) {
    liderou = simNao(d.liderou, 'Responda se já trabalhou como líder, supervisor(a) ou gerente.', 'liderou');
    if (liderou) {
      const lista = Array.isArray(d.lids) ? d.lids : [];
      if (!lista.length || lista.length > 10) recusar('Conte pelo menos uma experiência de liderança (até 10).', 'lids');
      lista.forEach((x: any, i: number) => {
        const empresa = texto(x?.empresa, 120);
        const descricao = texto(x?.descricao, 400);
        if (!empresa) recusar(`Liderança ${i + 1}: falta a empresa.`, 'lids');
        if (!descricao) recusar(`Liderança ${i + 1}: conte o que você fazia.`, 'lids');
        experiencias.push({
          tipo: 'lideranca',
          empresa,
          funcao: null,
          cargo: um(x?.cargo, CARGOS, `Liderança ${i + 1}: falta o cargo.`, 'lids'),
          equipe: um(x?.equipe, EQUIPES, `Liderança ${i + 1}: falta o tamanho da equipe.`, 'lids'),
          tempo: um(x?.tempo, TEMPOS, `Liderança ${i + 1}: falta por quanto tempo.`, 'lids'),
          vinculo: um(x?.vinculo, VINCULOS, `Liderança ${i + 1}: falta o vínculo (carteira ou informal).`, 'lids'),
          atual: false,
          descricao,
        });
      });
    }
  }

  // 5 · estudos e cursos
  const estuda = simNao(d.estuda, 'Responda se você ainda estuda.', 'estuda');
  const grauEstudo = estuda
    ? um(d.grau_atual, GRAU_ATUAL, 'Escolha o que você está cursando.', 'grau_atual')
    : um(d.grau_final, GRAU_FINAL, 'Escolha até onde você estudou.', 'grau_final');
  const escola = texto(d.escola, 120);
  if (!escola) recusar(estuda ? 'Escreva onde você estuda.' : 'Escreva onde você estudou por último.', 'escola');
  const turnoEstudo = estuda ? um(d.turno_estudo, TURNOS_ESTUDO, 'Escolha o turno da sua aula.', 'turno_estudo') : null;
  const cursosSituacao = um(d.cursos_sit, ['fazendo', 'fez', 'nunca'] as const, 'Responda sobre cursos.', 'cursos_sit');
  const cursos: CursoDaFicha[] = [];
  if (cursosSituacao !== 'nunca') {
    const lista = Array.isArray(d.cursos) ? d.cursos : [];
    if (!lista.length || lista.length > 10) recusar('Conte pelo menos um curso (até 10).', 'cursos');
    lista.forEach((x: any, i: number) => {
      const nomeCurso = texto(x?.nome, 80);
      const onde = texto(x?.onde, 80);
      if (!nomeCurso || !onde) recusar(`Curso ${i + 1}: falta qual curso ou onde.`, 'cursos');
      cursos.push({ nome: nomeCurso, onde, situacao: um(x?.situacao, ['fazendo', 'concluido', 'parou'] as const, `Curso ${i + 1}: falta a situação.`, 'cursos') });
    });
  }

  // 6 · onde mora (só o bairro — CI-14) e como chega
  const bairro = texto(d.bairro, 80);
  if (!bairro) recusar('Coloque o bairro.', 'bairro');
  const meios = varios(d.meio, MEIOS, 'Conte como você viria para o trabalho.', 'meio');
  let conducoes: number | null = null;
  if (meios.includes('publico')) {
    conducoes = Number(d.conducoes);
    if (!Number.isInteger(conducoes) || conducoes < 1 || conducoes > 4) recusar('Diga quantas conduções você pega.', 'conducoes');
  }
  let uberMotivo: string | null = null;
  let uberObs: string | null = null;
  if (meios.includes('uber')) {
    uberMotivo = um(d.uber_motivo, UBER_MOTIVOS, 'Conte por que usaria Uber.', 'uber_motivo');
    uberObs = texto(d.uber_obs, 200) || null;
    if (uberMotivo === 'outro' && !uberObs) recusar('Escreva o motivo do Uber.', 'uber_motivo');
  }
  let valorIda: number | null = null;
  let valorVolta: number | null = null;
  if (meios.includes('publico') || meios.includes('uber')) {
    valorIda = reais(d.valor_ida);
    valorVolta = reais(d.valor_volta);
    const ok = (n: number | null) => n !== null && Number.isFinite(n) && n > 0 && n <= 500;
    if (!ok(valorIda) || !ok(valorVolta)) recusar('Informe quanto gasta de condução na ida e na volta.', 'valor');
  }

  // 7 · para terminar
  const trabalhando = simNao(d.trabalhando, 'Responda se está trabalhando agora.', 'trabalhando');
  const comeca = um(d.comeca, COMECA, 'Escolha quando pode começar.', 'comeca');
  if (comeca === 'aviso' && !trabalhando) recusar('"Depois do aviso prévio" só para quem trabalha hoje.', 'comeca');
  const respostas: Record<string, string> = {};
  if (pagina.perguntas.cnh && setores.includes('delivery')) {
    respostas.cnh = um(d.cnh, ['sim', 'tirando', 'nao'] as const, 'Responda sobre a CNH.', 'cnh');
    respostas.moto = um(d.moto, ['sim', 'nao'] as const, 'Responda sobre a moto.', 'moto');
  }
  if (pagina.perguntas.feriados && d.feriados) respostas.feriados = um(d.feriados, ['sim', 'alguns', 'nao'] as const, 'Feriados: opção inválida.', 'feriados');
  if (pagina.perguntas.ja_trabalhou && d.ja_trabalhou) respostas.ja_trabalhou = um(d.ja_trabalhou, ['sim', 'nao'] as const, 'Opção inválida.', 'ja_trabalhou');
  if (pagina.perguntas.indicacao && d.indicado_por) respostas.indicado_por = texto(d.indicado_por, 80);
  if (pagina.perguntas.sobre && d.sobre) respostas.sobre = texto(d.sobre, 400);
  const origemDeclarada = d.origem_declarada ? um(d.origem_declarada, ORIGENS_DECLARADAS, 'Como ficou sabendo: opção inválida.', 'origem') : null;
  if (d.consentimento !== true) recusar('Para enviar, marque que concorda com a guarda dos dados.', 'consentimento');
  const comunicacao = d.comunicacao === true;
  // O banco de talentos: caixa à parte, desmarcada — só o `true` de verdade vale (V15).
  const banco = d.banco === true;

  return {
    nome, maiorDe18, telefone, email, funcoes, setores, tipoVaga, escala, dias, obsHorarios,
    experiencia, liderou, experiencias, estuda, grauEstudo, escola, turnoEstudo, cursosSituacao, cursos,
    bairro, meios, conducoes, uberMotivo, uberObs, valorIda, valorVolta, trabalhando, comeca, respostas, origemDeclarada,
    comunicacao, banco, ignorados,
  };
}

/** A marca de origem do link (`?o=balcao`): só letras minúsculas, números e hífen; outra coisa vira nula. */
export function lerOrigem(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,29}$/.test(s) ? s : null;
}

// ── F5a (mig 430): de onde vêm as fichas ──────────────────────────────────────────────────────────────────────────

/** Os canais do robô que mandam o link da ficha (`pagina-para-o-robo.ts`: `?o=whatsapp`, `?o=direct`, `?o=messenger`). */
export const ORIGENS_DO_ROBO: Record<string, string> = { whatsapp: 'Robô no WhatsApp', direct: 'Robô no Direct do Instagram', messenger: 'Robô no Messenger' };

/**
 * Frente 1: a ficha que nasceu na pré-entrevista pelo atendente (`portao.ts` grava `origem = 'pre_entrevista'`). Não passa
 * pela página — linha própria, sem aberturas. O `_` não passa no `lerOrigem`: nenhum link da página consegue fingir esta.
 */
export const ORIGEM_DA_PRE_ENTREVISTA = 'pre_entrevista';

/** Os períodos que a tela oferece (dias, contando hoje). */
export const PERIODOS_DAS_ABERTURAS = [7, 30, 90] as const;

/**
 * A origem que CONTA: o código de um QR da loja ou um canal do robô; qualquer outra coisa (vazia, apagada, inventada)
 * vira '' — "link sem origem". Ninguém cria linha com texto que a loja não criou.
 */
export function origemQueConta(v: unknown, codigosDosQr: ReadonlySet<string>, sites: Readonly<Record<string, string>> = {}): string {
  const o = lerOrigem(v);
  if (!o) return '';
  return codigosDosQr.has(o) || o in ORIGENS_DO_ROBO || o in sites ? o : '';
}

export interface OrigemDasFichas {
  origem: string;
  nome: string;
  /** `conversa`: a pré-entrevista pelo atendente (sem a página; nunca tem aberturas). `site`: o link do texto pronto para um site de vagas. */
  tipo: 'qr' | 'robo' | 'link' | 'conversa' | 'site';
  aberturas: number;
  fichas: number;
}

/**
 * Junta as aberturas e as fichas do período por origem: cada QR da loja aparece (mesmo zerado — o cartão do QR mostra
 * "nenhuma abertura"); os canais do robô e o "link sem origem" só quando têm número. A ficha de origem que não conta mais
 * (o QR apagado) soma no "link sem origem". Ordem: mais fichas, depois mais aberturas, depois o nome.
 */
export function origensDasFichas(
  qrs: Array<{ codigo: string; nome: string }>,
  aberturas: Array<{ origem: string; n: number }>,
  fichas: Array<{ origem: string | null; n: number }>,
  /** Os sites de vagas com link próprio (`vagas-em-ordem/texto-da-vaga.ts`): só com a peça ligada. */
  sites: Readonly<Record<string, string>> = {},
): OrigemDasFichas[] {
  const codigos = new Set(qrs.map((q) => q.codigo));
  const m = new Map<string, OrigemDasFichas>();
  const pegar = (origem: string): OrigemDasFichas => {
    let o = m.get(origem);
    if (!o) {
      const qr = qrs.find((q) => q.codigo === origem);
      o = qr
        ? { origem, nome: qr.nome, tipo: 'qr', aberturas: 0, fichas: 0 }
        : origem in ORIGENS_DO_ROBO
          ? { origem, nome: ORIGENS_DO_ROBO[origem], tipo: 'robo', aberturas: 0, fichas: 0 }
          : origem in sites
          ? { origem, nome: sites[origem], tipo: 'site', aberturas: 0, fichas: 0 }
          : { origem: '', nome: 'Link sem origem', tipo: 'link', aberturas: 0, fichas: 0 };
      m.set(o.origem, o);
    }
    return o;
  };
  for (const q of qrs) pegar(q.codigo);
  for (const a of aberturas) pegar(origemQueConta(a.origem, codigos, sites)).aberturas += Number(a.n) || 0;
  for (const f of fichas) {
    if (f.origem === ORIGEM_DA_PRE_ENTREVISTA) {
      const o = m.get(ORIGEM_DA_PRE_ENTREVISTA) ?? { origem: ORIGEM_DA_PRE_ENTREVISTA, nome: 'Pré-entrevista no WhatsApp', tipo: 'conversa' as const, aberturas: 0, fichas: 0 };
      o.fichas += Number(f.n) || 0;
      m.set(ORIGEM_DA_PRE_ENTREVISTA, o);
      continue;
    }
    pegar(origemQueConta(f.origem, codigos, sites)).fichas += Number(f.n) || 0;
  }
  return [...m.values()]
    .filter((o) => o.tipo === 'qr' || o.aberturas > 0 || o.fichas > 0)
    .sort((a, b) => b.fichas - a.fichas || b.aberturas - a.aberturas || a.nome.localeCompare(b.nome, 'pt-BR'));
}

// ── F4b, parte 1: avisar o banco de talentos (protótipo `mockups/regem-vagas-talentos.html`, decisões 2 e 3) ─────────
// Sem número de marketing (esta parte): a gaveta abre cada conversa no WhatsApp de quem avisa, com a mensagem pronta, e
// "Marquei como avisado" guarda no histórico da ficha (`candidato_evento` tipo 'comunicacao', de 'aviso_vaga', para = a
// função). O envio pelo número de marketing da loja (a fila das campanhas, o modelo `vaga_aberta`) é a parte 2.

/** Cada pessoa recebe o aviso de uma função uma vez a cada 30 dias (decisão 2). */
export const DIAS_ENTRE_AVISOS = 30;
/** O marcador do aviso no histórico da ficha. */
export const DE_DO_AVISO = 'aviso_vaga';

const horaCurta = (s: string) => {
  const [hh, mm] = String(s ?? '').split(':');
  return mm === '00' ? `${Number(hh)}h` : `${Number(hh)}h${mm}`;
};
const NOME_CURTO_DO_DIA: Record<string, string> = { seg: 'seg', ter: 'ter', qua: 'qua', qui: 'qui', sex: 'sex', sab: 'sáb', dom: 'dom' };

/** A vaga numa linha, pela Página de vagas: "12x36, das 15h às 3h · R$ 1.900,00" (as escalas ligadas e o salário). */
export function detalheDaVaga(p: Pick<PaginaDeVagas, 'vagaFixa' | 'horista' | 'horarios'>, f: Pick<FuncaoDaPagina, 'salario'>): string {
  const h = p.horarios;
  const escalas = [
    p.vagaFixa && h?.['12x36']?.ativa ? `12x36, das ${horaCurta(h['12x36'].inicio)} às ${horaCurta(h['12x36'].fim)}` : '',
    p.vagaFixa && h?.['5x2']?.ativa ? `5x2, das ${horaCurta(h['5x2'].inicio)} às ${horaCurta(h['5x2'].fim)}` : '',
    p.horista && h?.horista?.ativa
      ? `horista${h.horista.dias?.length ? ` (${h.horista.dias.map((d) => NOME_CURTO_DO_DIA[d] ?? d).join(', ')})` : ''}`
      : '',
  ].filter(Boolean);
  return [...escalas, String(f.salario ?? '').trim()].filter(Boolean).join(' · ');
}

/**
 * A mensagem pronta para o WhatsApp de quem avisa — o texto do modelo `vaga_aberta` do protótipo, sem o rodapé do "SAIR"
 * (quem trata o SAIR é o robô do número de marketing; aqui a resposta chega ao WhatsApp de quem avisou).
 */
export function mensagemDoAviso(p: { nome: string; loja: string; funcao: string; detalhe: string }): string {
  const primeiro = String(p.nome ?? '').trim().split(/\s+/)[0] || '';
  return (
    `Olá${primeiro ? `, ${primeiro}` : ''}! A ${p.loja} abriu vaga de ${p.funcao}${p.detalhe ? ` (${p.detalhe})` : ''}. ` +
    'Você deixou sua ficha no nosso banco de talentos. Quer participar da seleção?\n\n' +
    'Se não quiser mais receber avisos de vaga, é só responder dizendo.'
  );
}

// ── F4b parte 2 (mig 438): o aviso pelo número de marketing da loja ──────────────────────────────────────────────────

/** O modelo da Meta do aviso (no `CATALOGO_RELACIONAMENTO` da API oficial). */
export const MODELO_DA_VAGA = 'vaga_aberta';
/** O ritmo das campanhas: uma mensagem por loja a cada N segundos (o Evolution, mais devagar, arrisca menos o número). */
export const RITMO_DO_AVISO_S = { evolution: 20, oficial: 7 } as const;
/** Quantas pessoas um pedido de aviso leva de uma vez. */
export const AVISOS_POR_PEDIDO = 300;

/** Os quatro parâmetros do modelo `vaga_aberta`: primeiro nome, a loja, a função e o detalhe da vaga. */
export function parametrosDoModeloDaVaga(p: { nome: string; loja: string; funcao: string; detalhe: string }): string[] {
  const primeiro = String(p.nome ?? '').trim().split(/\s+/)[0] || 'tudo bem';
  return [primeiro, String(p.loja ?? '').trim() || 'loja', String(p.funcao ?? '').trim(), String(p.detalhe ?? '').trim() || 'detalhes na página de vagas'];
}

/**
 * O texto do aviso pela conexão do Evolution (sem modelo e sem botões): o mesmo do modelo, com as duas respostas escritas
 * — "Tenho interesse" e SAIR — que a entrada do número de marketing reconhece.
 */
export function mensagemDoAvisoPeloMarketing(p: { nome: string; loja: string; funcao: string; detalhe: string }): string {
  const primeiro = String(p.nome ?? '').trim().split(/\s+/)[0] || '';
  return (
    `Olá${primeiro ? `, ${primeiro}` : ''}! A ${p.loja} abriu vaga de ${p.funcao}${p.detalhe ? ` (${p.detalhe})` : ''}. ` +
    'Você deixou sua ficha no nosso banco de talentos. Quer participar da seleção?\n\n' +
    'Responda *Tenho interesse* para participar, ou SAIR para não receber mais.'
  );
}

/** Por onde o aviso sai agora (o bloco "Por onde sai" da gaveta, decisão 5 do protótipo). */
export type ViaDoAviso = 'oficial_aprovado' | 'oficial_analise' | 'oficial_sem_modelo' | 'oficial_recusado' | 'evolution' | 'sem';

/**
 * A via, pelo número de marketing da loja e pela situação do modelo na Meta: sem número de marketing ligado → 'sem' (a
 * parte 1, pelo WhatsApp de quem avisa); Evolution → 'evolution'; oficial → pela situação do `vaga_aberta`.
 */
export function viaDoAviso(n: { provedor: string | null; vinculado: boolean } | null, statusDoModelo: string | null): ViaDoAviso {
  if (!n || !n.vinculado) return 'sem';
  if (n.provedor === 'evolution') return 'evolution';
  if (statusDoModelo === 'aprovado') return 'oficial_aprovado';
  if (statusDoModelo === 'pendente') return 'oficial_analise';
  if (statusDoModelo === 'rejeitado' || statusDoModelo === 'pausado') return 'oficial_recusado';
  return 'oficial_sem_modelo';
}

/** A via deixa mandar pela fila? Só com o modelo aprovado ou pelo Evolution. */
export const viaManda = (v: ViaDoAviso) => v === 'oficial_aprovado' || v === 'evolution';

// ── as respostas ao aviso pelo número de marketing (cenas 3 e 4 do protótipo) ────────────────────────────────────────

/** "Tenho interesse" (o botão do modelo) e as formas escritas que valem como ele — só na resposta a um aviso recente. */
const RESPONDE_INTERESSE = /^(tenho interesse|interesse|sim|quero|quero participar|tenho interesse sim)[.!]*$/;
/** "Não quero mais receber" (o botão): sai dos avisos de VAGA da loja (o SAIR sai também das ofertas). */
const RESPONDE_NAO_QUERO = /^n[aã]o quero (mais )?receber[.!]*$/;

/**
 * O que a resposta ao aviso quer: participar, sair dos avisos de vaga ("Não quero mais receber"), sair de tudo (o SAIR —
 * a palavra única `PEDE_SAIDA`, V94) — ou nada disso (null).
 */
export function respostaAoAviso(texto: unknown): 'interesse' | 'nao_quero' | 'sair' | null {
  const t = String(texto ?? '').trim().toLowerCase();
  if (RESPONDE_INTERESSE.test(t)) return 'interesse';
  if (RESPONDE_NAO_QUERO.test(t)) return 'nao_quero';
  if (PEDE_SAIDA.test(t)) return 'sair';
  return null;
}

/** A resposta ao "Tenho interesse" (cena 3). */
export function textoDoInteresse(nome: unknown, loja: string): string {
  const primeiro = String(nome ?? '').trim().split(/\s+/)[0];
  return `Obrigado${primeiro ? `, ${primeiro}` : ''}! Avisamos a equipe da ${loja}. Eles chamam você por aqui para combinar a entrevista.`;
}

/** A resposta ao "Não quero mais receber" e ao SAIR (cena 4), com a data em que a ficha se apaga (`expurgo_em`). */
export function textoDaSaidaDosAvisos(nome: unknown, loja: string, expurgoEm: string | Date | null): string {
  const primeiro = String(nome ?? '').trim().split(/\s+/)[0];
  const d = expurgoEm ? (expurgoEm instanceof Date ? expurgoEm.toISOString() : String(expurgoEm)).slice(0, 10) : '';
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(d) ? ` Sua ficha fica guardada até ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} e depois é apagada.` : '';
  return `Pronto${primeiro ? `, ${primeiro}` : ''}. Você não recebe mais avisos de vaga da ${loja}.${ate}`;
}

/**
 * Por que uma pessoa do banco de talentos NÃO recebe o aviso desta função — ou null (recebe). Na ordem: pediu para sair
 * das mensagens, nunca autorizou, já foi avisada desta função nos últimos 30 dias (com a data em que pode de novo).
 */
export function motivoDeNaoAvisar(
  c: { aceitaEm: string | Date | null; canceladaEm: string | Date | null; avisadoEm: string | Date | null },
  hoje: string,
): string | null {
  const dia = (v: string | Date) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
  const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  if (c.canceladaEm) return `pediu para não receber mensagens em ${br(dia(c.canceladaEm))}`;
  if (!c.aceitaEm) return 'não autorizou mensagens na ficha';
  if (c.avisadoEm) {
    const d = new Date(`${dia(c.avisadoEm)}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + DIAS_ENTRE_AVISOS);
    const deNovo = d.toISOString().slice(0, 10);
    if (deNovo > hoje) return `já foi avisada desta função em ${br(dia(c.avisadoEm))} (de novo a partir de ${br(deNovo)})`;
  }
  return null;
}

/** Endereço público a partir do nome da loja: minúsculas, sem acento, hífen no lugar do resto. */
export function slug(nome: string): string {
  const s = String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return s.length >= 3 ? s : `vagas-${s || 'loja'}`.slice(0, 32);
}

// Sem 0/O, 1/I/L: o candidato lê o protocolo ao telefone.
const ALFABETO_PROTOCOLO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** O número que o candidato guarda (ex.: K7Q2XD — mostrado como K7Q-2XD). Único por empresa (o banco confere). */
export function gerarProtocolo(): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += ALFABETO_PROTOCOLO[randomInt(ALFABETO_PROTOCOLO.length)];
  return s;
}

/** O protocolo como o candidato lê (K7Q2XD → K7Q-2XD), igual à tela de ficha recebida. */
export const protocoloLegivel = (p: string): string => (p.length === 6 ? `${p.slice(0, 3)}-${p.slice(3)}` : p);

/**
 * A confirmação da ficha no WhatsApp (F3 parte b, §10 do plano): sai na conversa que a pessoa abriu com a loja (janela de
 * 24 h da API oficial), uma vez por ficha. Só o primeiro nome e o protocolo — nada da ficha além disso.
 */
export function textoDaConfirmacao(nome: string, protocolo: string): string {
  const primeiro = String(nome ?? '').trim().split(/\s+/)[0] ?? '';
  return `Recebemos sua ficha nº ${protocoloLegivel(protocolo)}${primeiro ? `, ${primeiro}` : ''}! A loja fala com você por este WhatsApp quando tiver uma vaga para o seu perfil.`;
}

/** A situação que a tela pede: só as da lista. */
export function lerSituacao(v: unknown): Situacao {
  return um(v, SITUACOES, 'Situação inválida.', 'situacao');
}

/**
 * A situação do "mudar a situação" (`PATCH …/situacao`): só as do funil que a mão põe — Novo, Em análise, Entrevista e
 * Banco de talentos. As outras têm porta própria (V169): a pré-entrevista é da conversa, Aprovado e Não seguiu saem da
 * decisão com o PIN, Contratado do "Contratar".
 */
export function lerSituacaoDaMao(v: unknown): Situacao {
  const s = lerSituacao(v);
  if ((SITUACOES_SO_POR_OUTRA_PORTA as readonly string[]).includes(s)) {
    const porta =
      s === 'contratado'
        ? 'Para contratar, use "Contratar" na ficha.'
        : s === 'pre_entrevista'
          ? '"Em pré-entrevista" é da conversa no WhatsApp.'
          : 'Aprovar ou encerrar é pela decisão na ficha, com o seu PIN.';
    throw new BadRequestException({ message: porta, code: 'SITUACAO_POR_OUTRA_PORTA', campo: 'situacao' });
  }
  return s;
}

/** As 16 perguntas da pré-entrevista, na ordem do protótipo (aba "Pré-entrevista"). */
export const PERGUNTAS_DA_PRE = 16;

/**
 * "Parou na Nª pergunta" da ficha em pré-entrevista: a pergunta depois da ÚLTIMA respondida, pelas colunas que cada resposta
 * grava na hora (a pergunta pulada — "Pular" na experiência, "Não preciso" na adaptação — não grava nada, por isso vale a
 * última, não a primeira em branco). Nenhuma respondida: a 1ª.
 */
export function perguntaOndeParou(c: Record<string, any>, semConducao = false): number {
  const pre = ehObjeto(c.pre_respostas) ? c.pre_respostas : {};
  const tem = (v: unknown) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);
  const respondidas = [
    tem(c.nome),
    tem(c.funcoes) || tem(c.vaga_id),
    tem(c.experiencia),
    tem(pre.experiencia),
    tem(c.dias),
    tem(c.turno),
    tem(c.maior_de_18),
    tem(c.tipo_vaga),
    tem(c.bairro),
    tem(c.tempo_ate_loja),
    tem(c.conducoes),
    tem(c.gasto_dia) || tem(pre.gasto),
    tem(c.volta_noite),
    tem(c.ctps_digital),
    tem(c.conta_banco),
    tem(c.adaptacao),
  ];
  // Sem as cinco da condução (do bairro à volta), a conversa tem 11.
  if (semConducao) respondidas.splice(8, 5);
  const ultima = respondidas.lastIndexOf(true);
  return Math.min(ultima + 2, respondidas.length);
}

// ── F2: a distância até a loja (mig 397) — o mapa auto-hospedado (OSRM da VPS, de carro), sem Google ─────────────────
/** Por que a distância não saiu (a tela explica cada um). */
export const FALHAS_DE_DISTANCIA = ['sem_ponto_da_loja', 'endereco_nao_achado', 'mapa_fora'] as const;
export type FalhaDeDistancia = (typeof FALHAS_DE_DISTANCIA)[number];
/** A rotina para depois disto; "Medir de novo" na ficha zera. */
export const MAX_TENTATIVAS_DE_DISTANCIA = 3;

/**
 * As buscas do endereço no mapa (Nominatim), da mais exata à mais larga: rua e número com bairro e cidade; sem a rua,
 * o bairro e a cidade (uma medida aproximada vale mais que nenhuma — a tela mostra "≈"). Sem repetir a mesma busca.
 */
export function buscasDoEndereco(c: { rua?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null }): string[] {
  const limpo = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim();
  // "Rio de Janeiro – RJ" (o que o ViaCEP devolve na ficha) → "Rio de Janeiro, RJ"
  const cidade = limpo(c.cidade).replace(/\s*[–—-]\s*([A-Za-z]{2})$/, ', $1');
  // número sem rua não localiza nada: a busca exata só existe com a rua
  const ruaENumero = limpo(c.rua) ? [limpo(c.rua), limpo(c.numero)].filter(Boolean).join(', ') : '';
  const juntar = (partes: string[]) => partes.filter(Boolean).join(', ');
  const buscas = [
    ruaENumero && cidade ? juntar([ruaENumero, limpo(c.bairro), cidade, 'Brasil']) : '',
    limpo(c.bairro) && cidade ? juntar([limpo(c.bairro), cidade, 'Brasil']) : '',
  ].filter(Boolean);
  return [...new Set(buscas)];
}

/** A distância em km com uma casa (o OSRM responde em metros). */
export const kmDeMetros = (m: number) => Math.round(m / 100) / 10;

// ── contratar (F4 de `docs/plano-vagas-candidatos.md` §11): a ficha vira colaborador ───────────────────────────────
// O colaborador nasce com o que a ficha já tem — nome, telefone, função, vínculo e jornada —, pelo MESMO cadastro de
// Cadastros › Colaboradores (o RBAC de nível e a auditoria dele). CPF, documentos e exame admissional se completam lá.

/** O nome de uma função para comparar: sem acento, minúsculas, sem o "(a)" do fim, espaços juntos. */
export function nomeDaFuncaoParaComparar(n: unknown): string {
  return String(n ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\((a|o|as|os)\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ContratadoDaFicha {
  nome: string;
  telefone: string;
  vinculo: 'clt' | 'horista' | 'intermitente';
  jornadaTipo: '5x2' | '12x36' | 'horista' | 'outro';
  /** A função da loja com o mesmo nome da primeira função da ficha — ou null (escolhe-se no cadastro). */
  funcaoId: string | null;
  /** A primeira função que o candidato marcou, como a página de vagas chama. */
  funcaoDaFicha: string | null;
}

/**
 * Os dados do colaborador a partir da ficha: vaga fixa (ou "tanto faz") = CLT com a escala da ficha (sem escala certa =
 * "outro", a definir); horista = vínculo e jornada horista. A função é casada pelo nome com as funções da loja.
 *
 * Com a DECISÃO gravada (frente 1 da contratação), ela manda: "Intermitente" = horista (o vínculo intermitente de verdade
 * chega com a admissão, frente 2); "Vaga CLT 12x36/5x2" = CLT com a escala da vaga.
 *
 * Frente 2 (o "Contratar" com o módulo Contratação ligado): o VÍNCULO PEDIDO no "Contratar" manda sobre os dois —
 * `intermitente` = vínculo `intermitente` com a jornada `horista` (o intermitente não tem escala fixa: a jornada é a de cada
 * convocação, CLT art. 452-A — a Escala trata a jornada `horista` sem padrão de folga, que é o que ele é); `clt_12x36` e
 * `clt_5x2` = CLT com a escala do vínculo.
 */
export function contratadoDaFicha(
  c: { nome: string; telefone: string; funcoes?: string[] | null; tipo_vaga: string | null; escala?: string | null; decisao?: string | null },
  funcoesDaPagina: FuncaoDaPagina[],
  funcoesDaLoja: Array<{ id: string; nome: string }>,
  vinculoPedido?: 'intermitente' | 'clt_12x36' | 'clt_5x2',
): ContratadoDaFicha {
  const pelaDecisao = c.decisao === 'clt_12x36' ? '12x36' : c.decisao === 'clt_5x2' ? '5x2' : null;
  const horista = c.decisao === 'intermitente' || (!pelaDecisao && c.tipo_vaga === 'horista');
  const escala = pelaDecisao ?? (c.escala === '12x36' || c.escala === '5x2' ? c.escala : null);
  const primeira = (c.funcoes ?? [])[0] ?? null;
  const funcaoDaFicha = primeira ? (funcoesDaPagina.find((f) => f.codigo === primeira)?.nome ?? primeira) : null;
  const alvo = nomeDaFuncaoParaComparar(funcaoDaFicha);
  const daLoja = alvo ? funcoesDaLoja.find((f) => nomeDaFuncaoParaComparar(f.nome) === alvo) : undefined;
  if (vinculoPedido) {
    return {
      nome: String(c.nome ?? '').trim(),
      telefone: String(c.telefone ?? '').trim(),
      vinculo: vinculoPedido === 'intermitente' ? 'intermitente' : 'clt',
      jornadaTipo: vinculoPedido === 'intermitente' ? 'horista' : vinculoPedido === 'clt_12x36' ? '12x36' : '5x2',
      funcaoId: daLoja?.id ?? null,
      funcaoDaFicha,
    };
  }
  return {
    nome: String(c.nome ?? '').trim(),
    telefone: String(c.telefone ?? '').trim(),
    vinculo: horista ? 'horista' : 'clt',
    jornadaTipo: horista ? 'horista' : (escala ?? 'outro'),
    funcaoId: daLoja?.id ?? null,
    funcaoDaFicha,
  };
}

// ── F5b: a condução dos aprovados (protótipo aprovado em 15/11/2026, decisão 8) ─────────────────────────────────────
/** Dias de trabalho no mês de cada escala. Horista = os dias marcados na ficha × 4,3 semanas. */
export const DIAS_NO_MES_DA_ESCALA: Record<string, number> = { '12x36': 15, '5x2': 22, '6x1': 26, '5x1': 25, '4x3': 17 };
export const SEMANAS_NO_MES = 4.3;

const centavos = (v: number) => Math.round(v * 100) / 100;

export interface ConducaoDaPessoa {
  /** O valor de ida + volta que a pessoa informou na ficha (nulo quando não informou). */
  porDia: number | null;
  /** Os dias de trabalho no mês pela escala (nulo quando a escala ainda é "a definir"). */
  diasNoMes: number | null;
  /** porDia × diasNoMes (nulo quando falta um dos dois — e aí não entra na soma). */
  porMes: number | null;
  /** A escala usada na conta: a jornada do colaborador (contratado) ou a da ficha (aprovado). */
  escala: string | null;
  /** Por que não entrou na soma. */
  motivo: 'sem_valor' | 'escala_a_definir' | null;
}

/**
 * A condução de uma pessoa: o valor que ela informou × os dias da escala. Contratado: vale a jornada do colaborador
 * (o que foi combinado); aprovado: a escala da ficha. "Tanto faz", "outro" ou horista sem dias = escala a definir.
 */
export function conducaoDaPessoa(c: {
  valorIda: number | null;
  valorVolta: number | null;
  tipoVaga: string | null;
  escala: string | null;
  dias: string[] | null;
  jornadaDoColaborador?: string | null;
  /** O gasto por dia (ida e volta) da pré-entrevista no WhatsApp — vale quando a ficha não tem a ida e a volta separadas. */
  gastoDia?: number | null;
}): ConducaoDaPessoa {
  const gasto = c.gastoDia === null || c.gastoDia === undefined || !Number.isFinite(Number(c.gastoDia)) ? null : centavos(Number(c.gastoDia));
  const porDia = c.valorIda === null || c.valorVolta === null ? gasto : centavos(Number(c.valorIda) + Number(c.valorVolta));
  const jornada = c.jornadaDoColaborador && c.jornadaDoColaborador !== 'outro' ? c.jornadaDoColaborador : null;
  const horista = jornada ? jornada === 'horista' : c.tipoVaga === 'horista';
  const escala = jornada ?? (horista ? 'horista' : c.escala);
  const diasDoHorista = (c.dias ?? []).length;
  const diasNoMes = horista
    ? diasDoHorista
      ? Math.round(diasDoHorista * SEMANAS_NO_MES * 10) / 10
      : null
    : escala && DIAS_NO_MES_DA_ESCALA[escala]
      ? DIAS_NO_MES_DA_ESCALA[escala]
      : null;
  const motivo = porDia === null ? 'sem_valor' : diasNoMes === null ? 'escala_a_definir' : null;
  return { porDia, diasNoMes, porMes: motivo ? null : centavos(porDia! * diasNoMes!), escala: escala ?? null, motivo };
}
