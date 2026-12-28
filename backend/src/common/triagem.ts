import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { exigirBooleano } from './exigir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A TRIAGEM DA CENTRAL DE ATENDIMENTO (Q2 do docs/plano-atendente-qualidade.md; protótipo
// `mockups/regem-triagem-atendimento.html` APROVADO pelo dono em 01/12/2026 com todas as recomendadas — Q-2 a Q-4, TR-1 a
// TR-13; mig 534). As regras puras: os cinco níveis, os ajustes da loja, o nível de base de um caso ("a IA propõe e o Regem
// confere os sinais; vale o maior" — Q-4) e o nível de AGORA (a subida pela espera — TR-3 — e o prazo da plataforma — TR-2).
//
// O nível de AGORA é calculado NA LEITURA, nunca regravado por uma rotina: o chamado sincroniza nos dois sentidos pela linha
// inteira (servidor da loja ↔ nuvem), e uma gravação a cada minuto apagaria o "Pegar" feito do outro lado (V139). A mesma conta
// existe em TS (`nivelAgora`: o "por que", o alvo) e em SQL (`nivelAgoraSql`: a ordem da fila ANTES do `limit` e a posição dita
// ao cliente) — um teste compara as duas nos mesmos casos (V74).

export const NIVEIS = [1, 2, 3, 4, 5] as const;
export type Nivel = (typeof NIVEIS)[number];
export const ehNivel = (v: unknown): v is Nivel => NIVEIS.includes(Number(v) as Nivel) && Number.isInteger(Number(v));

/** O nome sempre vai junto da cor (TR-1): a cor nunca vai sozinha. */
export const NOME_DO_NIVEL: Record<Nivel, string> = {
  1: 'Imediato',
  2: 'Muito urgente',
  3: 'Urgente',
  4: 'Pouco urgente',
  5: 'Não urgente',
};

export type AvisoAoGerente = 'hora' | 'alvo' | 'nao';
export type AlvoDoNaoUrgente = 'dia' | 120 | 240;

/** Os ajustes da triagem da loja (`delivery_config.triagem`, mig 534). Os tempos são o alvo até alguém PEGAR o caso (TR-4). */
export type AjustesDaTriagem = {
  alvos: { 2: number; 3: number; 4: number; 5: AlvoDoNaoUrgente };
  /** Subir o nível quando passar do tempo-alvo (um de cada vez). */
  subir: boolean;
  /** Até onde a espera sobe sozinha (TR-3): 2 = Muito urgente (o Imediato fica para o que é grave); 1 = Imediato. */
  teto: 1 | 2;
  avisar: Record<Nivel, AvisoAoGerente>;
  /** TR-12: mensagens seguidas sem ninguém responder no meio, numa janela, sobem para Muito urgente. */
  mensagensSeguidas: number;
  janelaMin: number;
  /** "Perto" no item faltando: a distância do entregador da loja (D1). */
  pertoM: number;
  /**
   * Q7 — o cliente IMPACIENTE (as mensagens seguidas acima, quando o robô atende) recebe a resposta curta também em ÁUDIO. A
   * voz gasta a franquia de áudios do DMS Graph: nasce DESLIGADO (a regra do custo mínimo do dono, 20/11/2026).
   */
  impacienteEmAudio: boolean;
};

export const TRIAGEM_PADRAO: AjustesDaTriagem = {
  alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' },
  subir: true,
  teto: 2,
  avisar: { 1: 'hora', 2: 'alvo', 3: 'nao', 4: 'nao', 5: 'nao' },
  mensagensSeguidas: 3,
  janelaMin: 2,
  pertoM: 500,
  impacienteEmAudio: false,
};

/** Os limites de cada ajuste — os mesmos da tela (V74). */
export const LIMITES_DA_TRIAGEM = {
  alvo2: [1, 15],
  alvo3: [5, 60],
  alvo4: [10, 180],
  mensagensSeguidas: [2, 10],
  janelaMin: [1, 10],
  pertoM: [100, 2000],
} as const;

const AVISOS: AvisoAoGerente[] = ['hora', 'alvo', 'nao'];
const inteiroEntre = (v: unknown, [min, max]: readonly [number, number]) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const alvoDoNaoUrgente = (v: unknown): AlvoDoNaoUrgente | null =>
  v === 'dia' ? 'dia' : Number(v) === 120 ? 120 : Number(v) === 240 ? 240 : null;

/**
 * Os ajustes GRAVADOS (o jsonb da loja, ou da empresa) prontos para usar: o que faltar ou vier torto vale o padrão — a leitura
 * nunca derruba a fila. A ordem dos tempos (Muito urgente < Urgente < Pouco urgente) também é conferida: fora de ordem, os padrões.
 */
export function ajustesDaTriagem(gravado: unknown): AjustesDaTriagem {
  const g = (gravado && typeof gravado === 'object' ? gravado : {}) as any;
  const a = g.alvos ?? {};
  const a2 = inteiroEntre(a[2] ?? a['2'], LIMITES_DA_TRIAGEM.alvo2) ?? TRIAGEM_PADRAO.alvos[2];
  const a3 = inteiroEntre(a[3] ?? a['3'], LIMITES_DA_TRIAGEM.alvo3) ?? TRIAGEM_PADRAO.alvos[3];
  const a4 = inteiroEntre(a[4] ?? a['4'], LIMITES_DA_TRIAGEM.alvo4) ?? TRIAGEM_PADRAO.alvos[4];
  const emOrdem = a2 < a3 && a3 < a4;
  const av = g.avisar ?? {};
  return {
    alvos: {
      2: emOrdem ? a2 : TRIAGEM_PADRAO.alvos[2],
      3: emOrdem ? a3 : TRIAGEM_PADRAO.alvos[3],
      4: emOrdem ? a4 : TRIAGEM_PADRAO.alvos[4],
      5: alvoDoNaoUrgente(a[5] ?? a['5']) ?? TRIAGEM_PADRAO.alvos[5],
    },
    subir: typeof g.subir === 'boolean' ? g.subir : TRIAGEM_PADRAO.subir,
    teto: Number(g.teto) === 1 ? 1 : 2,
    avisar: Object.fromEntries(
      NIVEIS.map((n) => [n, AVISOS.includes(av[n] ?? av[String(n)]) ? (av[n] ?? av[String(n)]) : TRIAGEM_PADRAO.avisar[n]]),
    ) as Record<Nivel, AvisoAoGerente>,
    mensagensSeguidas: inteiroEntre(g.mensagensSeguidas, LIMITES_DA_TRIAGEM.mensagensSeguidas) ?? TRIAGEM_PADRAO.mensagensSeguidas,
    janelaMin: inteiroEntre(g.janelaMin, LIMITES_DA_TRIAGEM.janelaMin) ?? TRIAGEM_PADRAO.janelaMin,
    pertoM: inteiroEntre(g.pertoM, LIMITES_DA_TRIAGEM.pertoM) ?? TRIAGEM_PADRAO.pertoM,
    // só o verdadeiro liga (o que faltar ou vier torto = desligado, o padrão)
    impacienteEmAudio: g.impacienteEmAudio === true,
  };
}

/**
 * Os ajustes de uma loja a partir do que está gravado na linha da EMPRESA (`delivery_config.triagem` da linha sem loja, mig
 * 534): os da loja em `lojas.<loja>` vencem os da empresa (o topo do objeto); sem nenhum, os padrões. A triagem nunca mora na
 * linha da loja: o `delivery_config` tem herança por LINHA (a da loja vence inteira — `configRaw`), e criar a linha da loja só
 * para a triagem tiraria dela os ajustes de entrega da empresa (ERR-450, V59).
 */
export function ajustesGravadosDaLoja(daEmpresa: unknown, unidadeId: string | null): AjustesDaTriagem {
  const g = daEmpresa && typeof daEmpresa === 'object' && !Array.isArray(daEmpresa) ? (daEmpresa as any) : null;
  const lojas = g?.lojas && typeof g.lojas === 'object' && !Array.isArray(g.lojas) ? g.lojas : null;
  const daLoja = unidadeId && lojas ? lojas[unidadeId] : null;
  return ajustesDaTriagem(daLoja && typeof daLoja === 'object' && !Array.isArray(daLoja) ? daLoja : g);
}

/**
 * O que a tela manda para SALVAR, por cima do que está gravado: o que não vem fica (V16); o liga/desliga só verdadeiro ou falso
 * (V15); número fora do limite ou fora de ordem é recusado com o motivo (a tela mostra o mesmo erro antes — V74).
 */
export function lerAjustesDaTriagem(dto: unknown, atual: AjustesDaTriagem): AjustesDaTriagem {
  const d = (dto ?? {}) as any;
  const r: AjustesDaTriagem = { ...atual, alvos: { ...atual.alvos }, avisar: { ...atual.avisar } };
  const num = (v: unknown, lim: readonly [number, number], rotulo: string) => {
    const n = inteiroEntre(v, lim);
    if (n == null) throw new BadRequestException(`${rotulo}: use um número inteiro entre ${lim[0]} e ${lim[1]}.`);
    return n;
  };
  const a = d.alvos ?? {};
  if (a[2] !== undefined) r.alvos[2] = num(a[2], LIMITES_DA_TRIAGEM.alvo2, 'Tempo-alvo do Muito urgente');
  if (a[3] !== undefined) r.alvos[3] = num(a[3], LIMITES_DA_TRIAGEM.alvo3, 'Tempo-alvo do Urgente');
  if (a[4] !== undefined) r.alvos[4] = num(a[4], LIMITES_DA_TRIAGEM.alvo4, 'Tempo-alvo do Pouco urgente');
  if (a[5] !== undefined) {
    const v = alvoDoNaoUrgente(a[5]);
    if (v == null) throw new BadRequestException('Tempo-alvo do Não urgente: "no dia", 2 horas ou 4 horas.');
    r.alvos[5] = v;
  }
  if (!(r.alvos[2] < r.alvos[3])) throw new BadRequestException(`O tempo do Urgente tem de ser maior que o do Muito urgente (${r.alvos[2]} min).`);
  if (!(r.alvos[3] < r.alvos[4])) throw new BadRequestException(`O tempo do Pouco urgente tem de ser maior que o do Urgente (${r.alvos[3]} min).`);
  if (d.subir !== undefined) r.subir = exigirBooleano(d.subir, 'Subir o nível quando passar do tempo-alvo');
  if (d.teto !== undefined) {
    if (Number(d.teto) !== 1 && Number(d.teto) !== 2) throw new BadRequestException('Sobe sozinho até: Muito urgente ou Imediato.');
    r.teto = Number(d.teto) as 1 | 2;
  }
  if (d.avisar !== undefined) {
    for (const n of NIVEIS) {
      const v = d.avisar?.[n] ?? d.avisar?.[String(n)];
      if (v === undefined) continue;
      if (!AVISOS.includes(v)) throw new BadRequestException(`Avisar o gerente no ${NOME_DO_NIVEL[n]}: na hora, se passar do alvo ou não avisar.`);
      r.avisar[n] = v;
    }
  }
  if (d.mensagensSeguidas !== undefined) r.mensagensSeguidas = num(d.mensagensSeguidas, LIMITES_DA_TRIAGEM.mensagensSeguidas, 'Mensagens seguidas');
  if (d.janelaMin !== undefined) r.janelaMin = num(d.janelaMin, LIMITES_DA_TRIAGEM.janelaMin, 'A janela das mensagens seguidas');
  if (d.pertoM !== undefined) r.pertoM = num(d.pertoM, LIMITES_DA_TRIAGEM.pertoM, 'Entregador perto');
  if (d.impacienteEmAudio !== undefined) r.impacienteEmAudio = exigirBooleano(d.impacienteEmAudio, 'Responder em áudio ao cliente impaciente');
  return r;
}

// ── os sinais ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Um sinal que o Regem conferiu e o nível mínimo que ele pede (a tabela "Sinal → nível mínimo" do protótipo). `em`: a hora em que
 * ele chegou a um caso JÁ aberto (o histórico da cor mostra cada um — TR-11); o que veio na abertura chega com o caso.
 */
export type Sinal = { codigo: CodigoDoSinal; nivel: Nivel; texto: string; em?: string };

export const SINAIS = {
  reacao_alergica: { nivel: 1, texto: 'Reação alérgica relatada' },
  // As falas que o Regem reconhece sozinho (`atendimento/fala-delicada.ts`): a equipe é chamada antes de a IA responder.
  passou_mal: { nivel: 1, texto: 'O cliente disse que alguém passou mal' },
  cobranca_em_dobro: { nivel: 1, texto: 'Cobrança em dobro' },
  pix_nao_confirmado: { nivel: 1, texto: 'Pix pago e o pedido não confirmado' },
  entregador_na_porta: { nivel: 1, texto: 'Entregador e cliente sem se achar na porta' },
  prazo_5: { nivel: 1, texto: 'Prazo da plataforma com 5 min ou menos' },
  prazo_15: { nivel: 2, texto: 'Prazo da plataforma com até 15 min' },
  pedido_atrasado: { nivel: 2, texto: 'O pedido passou da previsão' },
  endereco_na_rua: { nivel: 2, texto: 'Endereço errado com o pedido já na rua' },
  mensagens_seguidas: { nivel: 2, texto: 'Mensagens seguidas sem resposta' },
  cliente_irritado: { nivel: 2, texto: 'Cliente irritado' },
  item_faltando_perto: { nivel: 2, texto: 'Item faltando com o entregador ainda perto' },
  alergia_com_pedido: { nivel: 2, texto: 'Alergia citada com o pedido na cozinha' },
  bebida_para_menor: { nivel: 2, texto: 'Menor de 18 anos e bebida alcoólica' },
  // A VENDA TRAVADA (ERR-1873, 22/12/2026): o cliente montando um pedido com o atendente e a equipe chamada — quase sempre o
  // endereço que não passou. Na primeira noite de uma loja no Regem esses casos entraram como Pouco urgente e as vendas se perderam.
  venda_travada_fechando: { nivel: 2, texto: 'O cliente quer pedir e a entrega fecha em menos de 30 min' },
  venda_travada: { nivel: 3, texto: 'O cliente quer pedir e travou (quase sempre o endereço)' },
  problema_depois_da_entrega: { nivel: 3, texto: 'Item faltando, errado, frio ou derramado depois da entrega' },
  mudanca_nao_feita: { nivel: 3, texto: 'Mudança que o atendente não pôde fazer' },
  cancelamento_com_preparo: { nivel: 3, texto: 'Cancelamento com o preparo começado' },
  dados_pessoais: { nivel: 4, texto: 'Pedido sobre os dados pessoais (LGPD)' },
} as const satisfies Record<string, { nivel: Nivel; texto: string }>;
export type CodigoDoSinal = keyof typeof SINAIS;
export const ehCodigoDoSinal = (v: unknown): v is CodigoDoSinal => typeof v === 'string' && Object.prototype.hasOwnProperty.call(SINAIS, v);
export const sinal = (codigo: CodigoDoSinal, texto?: string): Sinal => ({ codigo, nivel: SINAIS[codigo].nivel as Nivel, texto: texto ?? SINAIS[codigo].texto });

/** Os sinais gravados (o jsonb do chamado) prontos para usar — o que não for sinal conhecido fica de fora. */
export function lerSinais(v: unknown): Sinal[] {
  if (!Array.isArray(v)) return [];
  const vistos = new Set<string>();
  const r: Sinal[] = [];
  for (const s of v) {
    if (!ehCodigoDoSinal(s?.codigo) || vistos.has(s.codigo)) continue;
    vistos.add(s.codigo);
    const x = sinal(s.codigo, typeof s.texto === 'string' && s.texto.trim() ? s.texto.trim().slice(0, 200) : undefined);
    const em = typeof s.em === 'string' && Number.isFinite(Date.parse(s.em)) ? new Date(s.em).toISOString() : null;
    r.push(em ? { ...x, em } : x);
  }
  return r;
}

/** Os sinais NOVOS que chegam a um caso já aberto, com a hora (o histórico da cor); o que já tinha hora fica com a dele. */
export const comAHora = (sinais: readonly Sinal[], agora: Date = new Date()): Sinal[] =>
  sinais.map((s) => (s.em ? s : { ...s, em: agora.toISOString() }));

/**
 * O nível padrão do TIPO do caso quando a IA não propõe e nenhum sinal pesa (TR-9): o endereço que parece fora da área (a cozinha
 * espera a resposta por 10 minutos, mig 652) — Muito urgente; mudança, erro e cancelamento — Urgente;
 * humano e outro — Pouco urgente; avaliação e os recados (fornecedor, vaga, parceria) — Não urgente.
 */
export function nivelPadraoDoTipo(tipo: unknown): Nivel {
  const t = String(tipo ?? '');
  if (t === 'fora_da_area') return 2;
  if (t === 'mudanca' || t === 'erro' || t === 'cancelamento' || t === 'retirada') return 3;
  if (t === 'avaliacao' || t === 'fornecedor' || t === 'vaga' || t === 'parceria') return 5;
  return 4;
}

/** A prioridade de antes da triagem (mig 343) vira sinal: "urgente" é o cliente irritado — Muito urgente no mínimo. */
export const sinaisDaPrioridade = (prioridade: unknown): Sinal[] => (prioridade === 'urgente' ? [sinal('cliente_irritado')] : []);

/**
 * O NÍVEL DE BASE do caso (Q-4): o maior (o mais urgente) entre o que a IA propôs e os sinais que o Regem conferiu. Sem a
 * proposta da IA, o padrão do tipo entra no lugar dela (TR-9). O número menor é o mais urgente.
 */
export function nivelDoCaso(o: { ia?: number | null; sinais: Sinal[]; tipo: unknown }): Nivel {
  const candidatos = [ehNivel(o.ia) ? Number(o.ia) : nivelPadraoDoTipo(o.tipo), ...o.sinais.map((s) => s.nivel)];
  return Math.min(...candidatos) as Nivel;
}

// ── o nível de AGORA ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * O que chega a um caso ABERTO (a soma do robô) sobe o nível de base? Vale o maior, e só sobe — nunca baixa. Depois de uma
 * mudança À MÃO (TR-5), a pessoa decidiu vendo os sinais daquela hora: só um sinal NOVO sobe de novo — nem a proposta nova da
 * IA nem um sinal que ela já tinha visto (a espera continua subindo pela conta do nível de agora). Devolve o nível novo, ou
 * null quando não sobe.
 */
export function nivelDaSoma(o: { base: Nivel; nivelManual: unknown; novoNivel: Nivel; novosSinais: Sinal[] }): Nivel | null {
  const m = o.nivelManual && typeof o.nivelManual === 'object' ? (o.nivelManual as { sinais?: unknown }) : null;
  let n: number = o.novoNivel;
  if (m) {
    const vistos = new Set<string>(Array.isArray(m.sinais) ? m.sinais.map(String) : []);
    const novos = o.novosSinais.filter((s) => !vistos.has(s.codigo));
    if (!novos.length) return null;
    n = Math.min(...novos.map((s) => s.nivel));
  }
  return n < o.base ? (n as Nivel) : null;
}

/** O alvo de cada nível em minutos (o Imediato é "já"; o Não urgente "no dia" não tem conta em minutos — não sobe sozinho). */
export function alvoEmMinutos(n: Nivel, a: AjustesDaTriagem): number | null {
  if (n === 1) return 0;
  if (n === 5) return a.alvos[5] === 'dia' ? null : a.alvos[5];
  return a.alvos[n];
}

/** O prazo da plataforma (disputa do iFood, cancelamento da 99) vira sinal (TR-2): 5 min ou menos, Imediato; até 15, Muito urgente. */
export function sinalDoPrazo(prazoEm: Date | string | null | undefined, agora: Date): Sinal | null {
  if (!prazoEm) return null;
  const falta = (new Date(prazoEm).getTime() - agora.getTime()) / 60_000;
  if (!Number.isFinite(falta)) return null;
  if (falta <= 5) return sinal('prazo_5');
  if (falta <= 15) return sinal('prazo_15');
  return null;
}

export type CasoNaTriagem = {
  /** O nível de base gravado (null = caso de antes da triagem: o padrão do tipo e a prioridade). */
  nivel: number | null;
  tipo: unknown;
  prioridade: unknown;
  sinais: unknown;
  nivelDesde: Date | string | null;
  criadoEm: Date | string;
  prazoEm?: Date | string | null;
  pegoEm?: Date | string | null;
  aguardandoDesde?: Date | string | null;
  responsavelId?: string | null;
  /** A última mudança à mão (TR-5): `sinais` = os códigos que pesavam quando a pessoa mudou. */
  nivelManual?: { sinais?: unknown } | null;
  /** O recado fora do horário da equipe (mig 379): o alvo conta da abertura — o fim do recado (TR-7). */
  recadoAte?: Date | string | null;
};

export type NivelAgora = {
  nivel: Nivel;
  /** O nível de base (o que a IA, os sinais e o tipo pediram — ou a pessoa). */
  base: Nivel;
  /** Quantos níveis a espera subiu (TR-3). */
  subiuPelaEspera: number;
  /** O nível só pela espera, sem o prazo da plataforma — o que vira a base quando o caso volta para a fila (TR-4). */
  pelaEspera: Nivel;
  /** Cada subida pela espera, com a hora em que o alvo venceu (o histórico da cor — TR-11). */
  subidas: { em: Date; de: Nivel; para: Nivel; alvoMin: number }[];
  /** O sinal do prazo da plataforma de agora, quando pesa. */
  prazo: Sinal | null;
  /** Até quando alguém deve PEGAR o caso no nível de agora (null = "no dia", ou o caso já está com alguém). */
  alvoEm: Date | null;
};

const comoData = (v: Date | string | null | undefined) => (v == null ? null : new Date(v));

/** O nível de base de um caso gravado — o caso de antes da triagem (sem `nivel`) usa o padrão do tipo e a prioridade. */
export function baseDoCaso(c: Pick<CasoNaTriagem, 'nivel' | 'tipo' | 'prioridade' | 'sinais'>): Nivel {
  if (ehNivel(c.nivel)) return Number(c.nivel) as Nivel;
  return nivelDoCaso({ ia: null, sinais: [...lerSinais(c.sinais), ...sinaisDaPrioridade(c.prioridade)], tipo: c.tipo });
}

/**
 * O NÍVEL DE AGORA: o de base, subindo um nível a cada tempo-alvo vencido sem ninguém pegar (TR-3, até o teto), e o prazo da
 * plataforma (TR-2). O relógio conta de `nivelDesde` (abriu, mudou à mão, voltou para a fila) e PARA no "Pegar" e no
 * "Aguardando o cliente" (TR-4). Depois de uma mudança à mão, o prazo só pesa se é um sinal NOVO (TR-5).
 */
export function nivelAgora(c: CasoNaTriagem, agora: Date, a: AjustesDaTriagem): NivelAgora {
  const base = baseDoCaso(c);
  const inicio = comoData(c.nivelDesde) ?? comoData(c.criadoEm) ?? agora;
  const recado = comoData(c.recadoAte);
  const desde = recado && Number.isFinite(recado.getTime()) && recado > inicio ? recado : inicio;
  const parado = [comoData(c.pegoEm), comoData(c.aguardandoDesde)].filter((d): d is Date => !!d && d > desde);
  const comAlguem = !!c.responsavelId || !!c.aguardandoDesde;
  // Com alguém (ou esperando o cliente) e sem a marca depois de `desde`: o relógio está parado desde `desde`.
  const ate = comAlguem && !parado.length ? desde : new Date(Math.min(agora.getTime(), ...parado.map((d) => d.getTime())));
  let n: Nivel = base;
  let t = desde.getTime();
  let subiu = 0;
  const subidas: NivelAgora['subidas'] = [];
  if (a.subir) {
    while (n > a.teto) {
      const alvo = alvoEmMinutos(n, a);
      if (alvo == null || ate.getTime() < t + alvo * 60_000) break;
      t += alvo * 60_000;
      subidas.push({ em: new Date(t), de: n, para: (n - 1) as Nivel, alvoMin: alvo });
      n = (n - 1) as Nivel;
      subiu++;
    }
  }
  const doManual = new Set<string>(Array.isArray(c.nivelManual?.sinais) ? (c.nivelManual!.sinais as unknown[]).map(String) : []);
  const pz = sinalDoPrazo(c.prazoEm, agora);
  const prazo = pz && !doManual.has(pz.codigo) ? pz : null;
  const nivel = (prazo ? Math.min(n, prazo.nivel) : n) as Nivel;
  const alvo = alvoEmMinutos(nivel, a);
  return {
    nivel,
    base,
    subiuPelaEspera: subiu,
    pelaEspera: n,
    subidas,
    prazo,
    alvoEm: comAlguem || alvo == null ? null : new Date((nivel === n ? t : agora.getTime()) + alvo * 60_000),
  };
}

/**
 * O AVISO AO GERENTE POR NÍVEL (T1b-2; o grupo "Triagem · avisar o gerente" do protótipo): o caso na fila, no nível de agora,
 * pede o aviso? "Na hora" avisa ao chegar no nível; "se passar do alvo" avisa quando o alvo do nível vence sem ninguém pegar
 * (o Imediato não tem alvo: é na hora); "não avisar" não avisa. Uma vez por nível: o caso já avisado neste nível ou num mais
 * urgente (`jaAvisado`, a marca `escalado` do caso) não avisa de novo; se SOBE depois, avisa no nível novo. Devolve o nível do
 * aviso, ou null.
 */
export function avisoDevido(t: Pick<NivelAgora, 'nivel' | 'alvoEm'>, a: AjustesDaTriagem, agora: Date, jaAvisado: number | null): Nivel | null {
  const n = t.nivel;
  if (jaAvisado != null && jaAvisado <= n) return null;
  const modo = a.avisar[n];
  if (modo === 'hora') return n;
  if (modo === 'alvo' && (n === 1 || (t.alvoEm != null && t.alvoEm.getTime() <= agora.getTime()))) return n;
  return null;
}

/** O nível gravado na marca `escalado` do caso (null = sem marca, ou a marca de antes da triagem, que não tinha nível). */
export function nivelDoEscalado(detalhe: unknown): number | null {
  const e = (detalhe as any)?.escalado;
  return e && typeof e === 'object' && ehNivel(e.nivel) ? Number(e.nivel) : null;
}

/** A linha do chamado como a fila lê (os nomes da consulta da Central). */
export type LinhaDaTriagem = {
  nivel?: unknown;
  nivelIa?: unknown;
  nivelIaMotivo?: unknown;
  tipo?: unknown;
  prioridade?: unknown;
  sinais?: unknown;
  nivelDesde?: Date | string | null;
  criadoEm: Date | string;
  prazoEm?: Date | string | null;
  pegoEm?: Date | string | null;
  aguardandoDesde?: Date | string | null;
  responsavelId?: string | null;
  nivelManual?: any;
  detalhe?: any;
};

/**
 * O que a tela mostra da triagem de um caso (TR-1, o bloco "Por que"): o nível de agora com o nome, o de base, o que a IA
 * propôs (ou "a IA não propôs" — TR-9), os sinais conferidos (os gravados, a prioridade de antes e o prazo de agora), quantos
 * níveis a espera subiu, o alvo e a última mudança à mão. Datas em ISO.
 */
/** A linha lida (os nomes da consulta) no formato da conta. */
export function casoDaLinha(c: LinhaDaTriagem): CasoNaTriagem {
  return {
    nivel: (c.nivel as number) ?? null,
    tipo: c.tipo,
    prioridade: c.prioridade,
    sinais: c.sinais,
    nivelDesde: c.nivelDesde ?? null,
    criadoEm: c.criadoEm,
    prazoEm: c.prazoEm ?? null,
    pegoEm: c.pegoEm ?? null,
    aguardandoDesde: c.aguardandoDesde ?? null,
    responsavelId: c.responsavelId ?? null,
    nivelManual: c.nivelManual ?? null,
    recadoAte: c.detalhe?.recado?.ate ?? null,
  };
}

/** Uma linha do HISTÓRICO DA COR (TR-11) — o que se sabe pelo próprio caso: a chegada, a mudança à mão, a subida pela espera, o aviso. */
export type MarcoDaCor = {
  em: string;
  tipo: 'chegou' | 'nivel' | 'manual' | 'espera' | 'aviso' | 'sinal';
  de: Nivel | null;
  para: Nivel | null;
  texto: string;
};

export function triagemParaATela(c: LinhaDaTriagem, agora: Date, a: AjustesDaTriagem) {
  const caso = casoDaLinha(c);
  const r = nivelAgora(caso, agora, a);
  const sinais = lerSinais([...(Array.isArray(c.sinais) ? (c.sinais as unknown[]) : []), ...sinaisDaPrioridade(c.prioridade), ...(r.prazo ? [r.prazo] : [])]);
  const m = c.nivelManual && typeof c.nivelManual === 'object' ? c.nivelManual : null;
  const manual = m
    ? {
        de: ehNivel(m.de) ? (Number(m.de) as Nivel) : null,
        para: ehNivel(m.para) ? (Number(m.para) as Nivel) : null,
        motivo: typeof m.motivo === 'string' ? m.motivo : null,
        porNome: typeof m.porNome === 'string' ? m.porNome : null,
        em: typeof m.em === 'string' ? m.em : null,
      }
    : null;
  const ia = ehNivel(c.nivelIa) ? { nivel: Number(c.nivelIa) as Nivel, motivo: typeof c.nivelIaMotivo === 'string' ? c.nivelIaMotivo : null } : null;
  return {
    nivel: r.nivel,
    nome: NOME_DO_NIVEL[r.nivel],
    base: r.base,
    ia,
    sinais,
    subiuPelaEspera: r.subiuPelaEspera,
    alvoEm: r.alvoEm ? r.alvoEm.toISOString() : null,
    manual,
    // O "por quê" curto da lista: o sinal novo que define o nível, a subida pela espera, a mudança à mão ou o que a IA disse.
    porque: porqueCurto(sinais, r, manual, Array.isArray(m?.sinais) ? (m!.sinais as unknown[]).map(String) : [], ia),
    historico: historicoDaCor(c, caso, r, manual),
  };
}

function porqueCurto(
  sinais: Sinal[],
  r: NivelAgora,
  manual: { porNome: string | null; motivo: string | null; para: Nivel | null } | null,
  vistosAMao: string[],
  ia: { motivo: string | null } | null,
): string {
  const doNivel = sinais.filter((s) => s.nivel === r.nivel);
  // 1. Um sinal que a pessoa NÃO viu ao mudar à mão e que define o nível de agora (o prazo que apertou, um sinal novo).
  const novo = doNivel.find((s) => !vistosAMao.includes(s.codigo));
  if (novo) return novo.texto;
  // 2. A espera subiu o nível.
  const ultima = r.subidas[r.subidas.length - 1];
  if (ultima) return `subiu: passou do alvo do ${NOME_DO_NIVEL[ultima.de]}`;
  // 3. A pessoa mudou à mão (os sinais que ela viu não desfazem a decisão — TR-5).
  if (manual?.para && manual.motivo) return `mudado à mão${manual.porNome ? ` por ${manual.porNome}` : ''}: ${manual.motivo}`;
  // 4. O sinal que pesa, o que a IA disse, o primeiro sinal.
  if (doNivel[0]) return doNivel[0].texto;
  if (ia?.motivo) return ia.motivo;
  return sinais[0]?.texto ?? '';
}

/**
 * O HISTÓRICO DA COR (TR-11) pelo que o próprio caso guarda — sem tabela nova: a chegada (com o nível, se ele não mudou depois),
 * a última vez que o nível mudou (um sinal novo, a volta para a fila ou a mudança à mão, com quem e o motivo), cada subida pela
 * espera com a hora em que o alvo venceu e o aviso ao gerente. A mudança à mão também fica na auditoria imutável.
 */
function historicoDaCor(c: LinhaDaTriagem, caso: CasoNaTriagem, r: NivelAgora, manual: { de: Nivel | null; para: Nivel | null; motivo: string | null; porNome: string | null; em: string | null } | null): MarcoDaCor[] {
  const iso = (d: unknown) => {
    const x = d instanceof Date ? d : new Date(String(d ?? ''));
    return Number.isFinite(x.getTime()) ? x.toISOString() : null;
  };
  const h: MarcoDaCor[] = [];
  const chegou = iso(caso.criadoEm);
  const mudou = iso(caso.nivelDesde);
  if (chegou) h.push({ em: chegou, tipo: 'chegou', de: null, para: mudou ? null : r.base, texto: mudou ? 'Chegou na fila' : 'Entrou na fila' });
  const manualEm = iso(manual?.em);
  if (manual && manualEm && manual.para)
    h.push({ em: manualEm, tipo: 'manual', de: manual.de, para: manual.para, texto: `${manual.porNome ?? 'Alguém da equipe'} mudou à mão — motivo: "${manual.motivo ?? ''}"` });
  // Cada sinal que chegou com o caso já aberto, com a hora (a divergência (1) da T2 fechada): o nível mínimo que ele pede.
  const comHora = lerSinais(c.sinais).filter((s) => !!s.em);
  for (const s of comHora) h.push({ em: s.em!, tipo: 'sinal', de: null, para: s.nivel, texto: s.texto });
  const perto = (a: string | null, b: string | null) => !!a && !!b && Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= 2000;
  // O relógio recomeçou sem ser a mudança à mão nem um sinal com hora (o caso voltou para a fila, ou um sinal de antes desta versão).
  if (mudou && !perto(manualEm, mudou) && !comHora.some((s) => perto(s.em ?? null, mudou)))
    h.push({ em: mudou, tipo: 'nivel', de: null, para: r.base, texto: 'Mudou de nível: um sinal novo, ou o caso voltou para a fila' });
  for (const s of r.subidas)
    h.push({ em: s.em.toISOString(), tipo: 'espera', de: s.de, para: s.para, texto: `passou do tempo-alvo (${s.alvoMin} min) sem ninguém pegar` });
  const e = c.detalhe?.escalado;
  const avisoEm = iso(e?.em);
  if (avisoEm && ehNivel(e?.nivel)) h.push({ em: avisoEm, tipo: 'aviso', de: null, para: Number(e.nivel) as Nivel, texto: 'O gerente foi avisado' });
  return h.sort((x, y) => x.em.localeCompare(y.em));
}

const APELIDO = /^[a-z_][a-z0-9_]*$/i;

/**
 * O MESMO nível de agora em SQL (para a fila ordenar ANTES do `limit` e para a posição dita ao cliente — V39, V74), sobre as
 * colunas do chamado `x` e a hora do servidor `agora`. A subida pela espera vira um `case` com os limites acumulados de cada
 * nível de base — montado daqui, com os tempos da loja (números, nunca texto de fora). Igual a `nivelAgora` nos mesmos casos
 * (o teste compara as duas).
 */
export function nivelAgoraSql(x: string, agora: Date, a: AjustesDaTriagem): SQL {
  if (!APELIDO.test(x)) throw new Error(`apelido de tabela inválido: ${x}`);
  // O nível de cada sinal sai do CATÁLOGO (como `lerSinais`), nunca do número gravado na linha: código desconhecido não pesa.
  const catalogo = Object.entries(SINAIS)
    .map(([codigo, s]) => `('${codigo}', ${s.nivel})`)
    .join(', ');
  const base = `coalesce(${x}.nivel, least(case when ${x}.prioridade = 'urgente' then 2 else 5 end, case ${x}.tipo
      when 'fora_da_area' then 2 when 'mudanca' then 3 when 'erro' then 3 when 'cancelamento' then 3 when 'retirada' then 3
      when 'avaliacao' then 5 when 'fornecedor' then 5 when 'vaga' then 5 when 'parceria' then 5 else 4 end,
      coalesce((select min(cat.n) from jsonb_array_elements(case when jsonb_typeof(${x}.sinais) = 'array' then ${x}.sinais else '[]'::jsonb end) s
                 join (values ${catalogo}) as cat(c, n) on cat.c = (s ->> 'codigo')), 5)))`;
  // De quando o relógio conta: abriu, mudou à mão ou voltou para a fila — e, no recado fora do horário, a abertura (TR-7).
  const recadoAte = `(${x}.detalhe #>> '{recado,ate}')`;
  const desde = `greatest(coalesce(${x}.nivel_desde, ${x}.criado_em),
      case when ${recadoAte} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then ${recadoAte}::timestamptz end)`;
  // Os minutos de espera até agora, parando no "Pegar" e no "Aguardando o cliente" (TR-4) — só os que vieram depois de `desde`.
  const marcaDepois = (col: string) => `coalesce(${x}.${col} > ${desde}, false)`;
  const ate = `case when (${x}.responsavel_id is not null or ${x}.aguardando_desde is not null)
        and not ${marcaDepois('pego_em')} and not ${marcaDepois('aguardando_desde')} then ${desde}
      else least(:agora::timestamptz, coalesce(case when ${x}.pego_em > ${desde} then ${x}.pego_em end, :agora::timestamptz),
        coalesce(case when ${x}.aguardando_desde > ${desde} then ${x}.aguardando_desde end, :agora::timestamptz)) end`;
  const espera = `(extract(epoch from (${ate} - ${desde})) / 60.0)`;
  // A subida: para cada base, os limites acumulados até o teto.
  const ramos: string[] = [];
  if (a.subir) {
    for (const b of [5, 4, 3, 2] as Nivel[]) {
      let acumulado = 0;
      const degraus: { limite: number; nivel: Nivel }[] = [];
      for (let n = b; n > a.teto; n = (n - 1) as Nivel) {
        const alvo = alvoEmMinutos(n, a);
        if (alvo == null) break;
        acumulado += alvo;
        degraus.push({ limite: acumulado, nivel: (n - 1) as Nivel });
      }
      for (const d of degraus.reverse()) ramos.push(`when b = ${b} and e >= ${d.limite} then ${d.nivel}`);
    }
  }
  const subida = ramos.length ? `case ${ramos.join(' ')} else b end` : 'b';
  // O prazo da plataforma (TR-2), fora o código que a pessoa já tinha visto ao mudar à mão (TR-5).
  const falta = `(extract(epoch from (${x}.prazo_em - :agora::timestamptz)) / 60.0)`;
  // só a LISTA conta (como no TS): um texto solto em `sinais` também casaria no `?` do jsonb
  const viu = (codigo: string) =>
    `coalesce(jsonb_typeof(${x}.nivel_manual -> 'sinais') = 'array' and (${x}.nivel_manual -> 'sinais') ? '${codigo}', false)`;
  const prazo = `case when ${x}.prazo_em is null then 5
      when ${falta} <= 5 then (case when ${viu('prazo_5')} then 5 else 1 end)
      when ${falta} <= 15 then (case when ${viu('prazo_15')} then 5 else 2 end) else 5 end`;
  const texto = `(select least((${subida}), (${prazo})) from (select (${base})::int as b, ${espera} as e) t)`;
  const partes = texto.split(':agora::timestamptz');
  return sql.join(
    partes.map((p, i) => (i === 0 ? sql.raw(p) : sql`${agora.toISOString()}::timestamptz${sql.raw(p)}`)),
    sql``,
  );
}
