import { BadRequestException } from '@nestjs/common';
import { querANoite } from '../pendencias';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A DECISÃO SOBRE O CANDIDATO (frente 1 da contratação, mig 580; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Pré-entrevista"): quem decide é uma pessoa — o presidente ou o gerente —, com o PIN. Seguir no intermitente, numa vaga
// CLT aberta da loja (12x36 ou 5x2) ou "Não seguir" com um dos três motivos da lista fechada. A decisão fica guardada por
// 2 anos (CI-15) e não volta atrás. As regras puras moram aqui; o serviço (`decisao.service.ts`) lê o banco e grava.

export const DECISOES = ['intermitente', 'clt_12x36', 'clt_5x2', 'nao_seguir'] as const;
export type Decisao = (typeof DECISOES)[number];
export const MOTIVOS_DO_NAO = ['horario', 'vaga_preenchida', 'impedimento_legal'] as const;
export type MotivoDoNao = (typeof MOTIVOS_DO_NAO)[number];

/** Os nomes da tela (protótipo, bloco "Decisão" e diálogo "Não seguir"). */
export const DECISAO_ROTULO: Record<Decisao, string> = {
  intermitente: 'Intermitente',
  clt_12x36: 'Vaga CLT 12x36',
  clt_5x2: 'Vaga CLT 5x2',
  nao_seguir: 'Não seguir',
};
export const MOTIVO_ROTULO: Record<MotivoDoNao, string> = {
  horario: 'Horário não combina',
  vaga_preenchida: 'Vaga preenchida',
  impedimento_legal: 'Impedimento legal',
};

/** A ficha só se decide nestas situações: a pré-entrevista não concluída não se decide; aprovado e contratado já foram. */
export const SITUACOES_QUE_DECIDEM = ['novo', 'analise', 'entrevista', 'banco'] as const;
/** A decisão fica guardada por 2 anos (CI-15). */
export const ANOS_DA_DECISAO = 2;
/** CI-17: a recusa da decisão travada (texto do protótipo). */
export const TRAVADO_PELA_IDADE = 'Travado: esta vaga pede 18 anos ou mais';

/** A escala da vaga CLT de cada decisão (nula fora da CLT). */
export function escalaDaDecisao(d: Decisao): '12x36' | '5x2' | null {
  return d === 'clt_12x36' ? '12x36' : d === 'clt_5x2' ? '5x2' : null;
}
export const ehSeguir = (d: Decisao) => d !== 'nao_seguir';

export interface PedidoDeDecisao {
  decisao: Decisao;
  motivo: MotivoDoNao | null;
  vagaId: string | null;
  pin: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Os campos que a tela manda (V158): o resto recusa com o nome, antes de gravar qualquer coisa. */
const CAMPOS_DA_DECISAO = ['decisao', 'motivo', 'vagaId', 'pin'] as const;

const recusar = (message: string, campo?: string): never => {
  throw new BadRequestException({ message, code: 'DECISAO_INVALIDA', campo: campo ?? null });
};

/**
 * Lê o corpo de `POST /vagas/candidatos/:id/decisao`. Só os quatro campos da tela, cada um com o valor exato: o motivo só no
 * "Não seguir" (e nele obrigatório), a vaga só na CLT (e nela obrigatória), o PIN sempre. Nada de "consertar" o valor (V158).
 */
export function lerDecisao(dto: unknown): PedidoDeDecisao {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) recusar('Decisão: formato inválido.');
  const d = dto as Record<string, any>;
  const estranhos = Object.keys(d).filter((k) => !(CAMPOS_DA_DECISAO as readonly string[]).includes(k));
  if (estranhos.length) recusar(`Campo que a decisão não aceita: ${estranhos.join(', ')}.`, estranhos[0]);
  const decisao = String(d.decisao ?? '') as Decisao;
  if (!(DECISOES as readonly string[]).includes(decisao)) recusar('Escolha "Intermitente", uma vaga CLT aberta ou "Não seguir".', 'decisao');
  let motivo: MotivoDoNao | null = null;
  if (decisao === 'nao_seguir') {
    motivo = String(d.motivo ?? '') as MotivoDoNao;
    if (!(MOTIVOS_DO_NAO as readonly string[]).includes(motivo)) recusar('Escolha o motivo da lista.', 'motivo');
  } else if (d.motivo !== undefined && d.motivo !== null && d.motivo !== '') recusar('O motivo vai só no "Não seguir".', 'motivo');
  let vagaId: string | null = null;
  if (escalaDaDecisao(decisao)) {
    vagaId = typeof d.vagaId === 'string' ? d.vagaId.trim() : '';
    if (!UUID.test(vagaId)) recusar('Escolha a vaga CLT aberta.', 'vagaId');
  } else if (d.vagaId !== undefined && d.vagaId !== null && d.vagaId !== '') recusar('A vaga vai só na decisão de vaga CLT.', 'vagaId');
  const pin = typeof d.pin === 'string' ? d.pin.trim() : typeof d.pin === 'number' ? String(d.pin) : '';
  if (!pin) recusar('Confirme com o seu PIN.', 'pin');
  if (pin.length > 12) recusar('PIN inválido.', 'pin');
  return { decisao, motivo, vagaId, pin };
}

/** "HH:MM" ou "HH:MM:SS" (a coluna `time` do Postgres) em minutos do dia; inválido = null. */
function minutos(h: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(h ?? ''));
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh <= 23 && mm <= 59 ? hh * 60 + mm : null;
}

/**
 * O turno entra na noite (22h às 5h — CLT art. 73 §2º; o menor de 18 não trabalha nela, art. 404)? A saída igual ou antes
 * da entrada passa da meia-noite. Horário que não se lê: não presume (falso).
 */
export function entraNaNoite(entrada: string | null | undefined, saida: string | null | undefined): boolean {
  const e = minutos(entrada);
  let s = minutos(saida);
  if (e === null || s === null) return false;
  if (s <= e) s += 1440;
  // As noites que um turno de até 24 h pode tocar: a de antes (0h–5h), a do dia (22h–5h) e a do dia seguinte.
  for (const [ini, fim] of [
    [-120, 300],
    [1320, 1740],
    [2760, 3180],
  ])
    if (e < fim && s > ini) return true;
  return false;
}

/**
 * CI-17: quem respondeu "Não" ao "18 anos ou mais?" tem a decisão travada quando a vaga é da noite (o turno que a pessoa quer
 * com noite, ou a vaga CLT que entra das 22h às 5h) ou a página de vagas pede 18 anos ou mais. Travada, só o "Não seguir"
 * com "Impedimento legal". Sem a resposta (a ficha antiga, com o nascimento), não presume.
 */
export function travadoPelaIdade(p: { maiorDe18: boolean | null | undefined; turno: string | null | undefined; idadeMinima: number | null | undefined; vagaNaNoite: boolean }): boolean {
  return p.maiorDe18 === false && (querANoite(p.turno) || Number(p.idadeMinima ?? 0) >= 18 || p.vagaNaNoite);
}

/** A situação da ficha depois da decisão: seguir = Aprovado; não seguir = Banco de talentos se ela aceitou e não cancelou. */
export function situacaoDepoisDaDecisao(d: Decisao, banco: { aceitoEm: unknown; canceladoEm: unknown }): 'aprovado' | 'banco' | 'reprovado' {
  if (ehSeguir(d)) return 'aprovado';
  return banco.aceitoEm && !banco.canceladoEm ? 'banco' : 'reprovado';
}

/** A mesma decisão de antes (o duplo toque): a decisão, o motivo e a vaga iguais. */
export function mesmaDecisao(gravada: { decisao: string; motivo: string | null; vagaId: string | null }, pedida: PedidoDeDecisao): boolean {
  return gravada.decisao === pedida.decisao && (gravada.motivo ?? null) === pedida.motivo && (gravada.vagaId ?? null) === pedida.vagaId;
}

// ── o retorno ao candidato (o texto do protótipo, bloco "O retorno ao candidato e o pedido de explicação") ────────────────

export interface DadosDoRetorno {
  decisao: Decisao;
  motivo: MotivoDoNao | null;
  /** O nome da ficha (o primeiro nome vai na saudação). */
  nome: string | null;
  loja: string;
  /** A função como a loja chama ("Atendimento (salão)"). */
  funcao: string | null;
  turno: string | null;
  /** Quem decidiu: o nome e o nível (presidente ou gerente). */
  quem: { nome: string | null; nivel: string | null };
  /** Ela segue no banco de talentos (aceitou e não cancelou). */
  noBanco: boolean;
  /** A trava da CI-17 (a menor de 18) e se a vaga é da noite — o motivo "impedimento legal" explica a regra. */
  travado: boolean;
  vagaDaNoite: boolean;
}

const primeiroNome = (n: string | null | undefined) => String(n ?? '').trim().split(/\s+/)[0] || '';

/** "Paula, gerente da loja" — sem o artigo do protótipo ("a gerente Paula"): a ficha não sabe o gênero de quem decidiu. */
export function quemDecidiuNoTexto(q: { nome: string | null; nivel: string | null }): string {
  const nome = primeiroNome(q.nome);
  const cargo = q.nivel === 'presidente' ? 'da direção da loja' : 'gerente da loja';
  return nome ? `${nome}, ${cargo}` : q.nivel === 'presidente' ? 'a direção da loja' : 'a gerência da loja';
}

const ONDE_DA_DECISAO: Record<Exclude<Decisao, 'nao_seguir'>, string> = {
  intermitente: 'no trabalho intermitente',
  clt_12x36: 'na vaga CLT 12x36, com carteira assinada e salário fixo no mês',
  clt_5x2: 'na vaga CLT 5x2, com carteira assinada e salário fixo no mês',
};

/** O motivo como o candidato lê. O impedimento legal da CI-17 explica a regra da vaga (protótipo, a Fernanda). */
function motivoNoTexto(d: DadosDoRetorno): string {
  if (d.motivo === 'horario') return 'Motivo: o horário não combina.';
  if (d.motivo === 'vaga_preenchida') return 'Motivo: a vaga foi preenchida.';
  if (d.travado)
    return d.vagaDaNoite || querANoite(d.turno)
      ? 'Motivo: impedimento legal. A vaga passa das 22h e é só para quem tem 18 anos ou mais.'
      : 'Motivo: impedimento legal. A vaga é só para quem tem 18 anos ou mais.';
  return 'Motivo: impedimento legal.';
}

/**
 * A mensagem do retorno (uma só, com os dois blocos do protótipo). Seguir: a boa notícia e o próximo passo — SEM prometer o
 * link da admissão (é da frente 2): a loja chama por aqui. Não seguir: o motivo, quem decidiu (uma pessoa) e o banco de
 * talentos quando ela está nele; o botão "Pedir explicação" vai junto (o serviço manda).
 */
export function textoDoRetorno(d: DadosDoRetorno): string {
  const nome = primeiroNome(d.nome);
  const funcao = String(d.funcao ?? '').trim();
  if (ehSeguir(d.decisao)) {
    return (
      `Oi${nome ? `, ${nome}` : ''}! Boa notícia: ${quemDecidiuNoTexto(d.quem)}, quer seguir com você ` +
      `${ONDE_DA_DECISAO[d.decisao as Exclude<Decisao, 'nao_seguir'>]}${funcao ? `, para ${funcao}` : ''}.\n\n` +
      'O próximo passo é a admissão: a loja vai chamar você por aqui para combinar. Não mande documentos por aqui.'
    );
  }
  const turno = d.turno === 'noite' ? ', à noite' : d.turno === 'dia' ? ', de dia' : '';
  const banco = d.noBanco
    ? d.travado
      ? ' Você está no banco de talentos: se abrir vaga de dia, a loja te avisa.'
      : ' Você está no banco de talentos: se abrir outra vaga, a loja te avisa.'
    : '';
  return (
    `Oi${nome ? `, ${nome}` : ''}. Obrigado pelo interesse na ${d.loja}. A loja não vai seguir com a sua candidatura` +
    `${funcao ? ` para ${funcao}` : ''}${turno}.\n\n` +
    `${motivoNoTexto(d)} Quem decidiu foi uma pessoa: ${quemDecidiuNoTexto(d.quem)}.${banco}`
  );
}

/** O botão do retorno do "Não seguir" (quem trata o toque é a pré-entrevista, A1). */
export const BOTAO_EXPLICACAO = { id: 'pre:explicar', titulo: 'Pedir explicação' } as const;

/**
 * O link `wa.me` com o texto pronto, para quem decide mandar do próprio WhatsApp quando o retorno não saiu (fora da janela de
 * 24 h, a equipe na conversa ou o envio que falhou). Sem o botão, o "Não seguir" ganha a linha do pedido de explicação.
 */
export function linkDoRetorno(telefone: string | null | undefined, texto: string, decisao: Decisao): string | null {
  const tel = String(telefone ?? '').replace(/\D/g, '');
  if (tel.length < 10) return null;
  const numero = tel.length > 11 && tel.startsWith('55') ? tel : `55${tel}`;
  const corpo = decisao === 'nao_seguir' ? `${texto}\n\nSe quiser saber mais sobre a decisão, é só pedir explicação por aqui.` : texto;
  return `https://wa.me/${numero}?text=${encodeURIComponent(corpo)}`;
}

/** O telefone mascarado da ficha sem nome: "(21) 9****-5678" (protótipo, a lista). */
export function telefoneMascarado(telefone: string | null | undefined): string {
  let d = String(telefone ?? '').replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length < 10) return d ? `****${d.slice(-4)}` : '';
  const ddd = d.slice(0, 2);
  const fim = d.slice(-4);
  return d.length === 11 ? `(${ddd}) ${d[2]}****-${fim}` : `(${ddd}) ****-${fim}`;
}
