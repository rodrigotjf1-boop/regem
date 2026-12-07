import { BadRequestException } from '@nestjs/common';
import { exigirBooleano } from './exigir';
import { PRAZO } from './tempo-estimado-niveis';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AJUSTES DO TEMPO ESTIMADO, A CHUVA E A CAUSA DO EPISÓDIO — F2b do `docs/plano-tempo-estimado.md` (mig 561). A régua ÚNICA
// que a rotina (a conta do prazo), as rotas (salvar, "Está chovendo", "Anotar a causa") e o atendente (a chuva confirmada) usam.
//
// • Os ajustes moram por LOJA (`tempo_loja_ajuste`); a loja sem linha usa os padrões — escritos aqui, no LEITOR (V59). Os limites
//   são os do protótipo: a margem de 5 a 30 (D3, padrão 15), o mínimo de 5 a 180 (vazio = o configurado − 10; sem ele, 20), o
//   máximo de 5 a 180 (padrão 90) e o extra da chuva de 0 a 30 (padrão +10). "Avisar no início" (D5) nasce desligado e só liga
//   com a curva da carga pronta (nível 3) — antes a loja não sabe quando a cozinha enche.
// • A chuva vem do botão "Está chovendo" (D6), que vale 2 horas; apertar de novo estende; "Parou de chover" fecha. Sem marca, a
//   chuva é "não sei" — nunca "não": ninguém apertar o botão não quer dizer que não chove.
// • A causa do episódio (T5): uma das seis do protótipo, com o texto opcional (obrigatório em "Outra"); a medida suspeita não
//   pede causa (é do canal, não da cozinha).

export type AjustesDoTempo = {
  margemMin: number;
  /** null = o padrão (o tempo configurado − 10; sem ele, 20). */
  minimoMin: number | null;
  maximoMin: number;
  extraChuvaMin: number;
  avisoNoInicio: boolean;
};

export const LIMITES_DO_TEMPO = {
  margemMin: { min: 5, max: 30 },
  minimoMin: { min: 5, max: 180 },
  maximoMin: { min: 5, max: 180 },
  extraChuvaMin: { min: 0, max: 30 },
} as const;

export const AJUSTES_DO_TEMPO_PADRAO: Readonly<AjustesDoTempo> = Object.freeze({
  margemMin: PRAZO.margemMin,
  minimoMin: null,
  maximoMin: PRAZO.maximoMin,
  extraChuvaMin: PRAZO.extraChuvaMin,
  avisoNoInicio: false,
});

type CampoNumerico = keyof typeof LIMITES_DO_TEMPO;

const ROTULO: Record<CampoNumerico, string> = {
  margemMin: 'a margem',
  minimoMin: 'o mínimo',
  maximoMin: 'o máximo',
  extraChuvaMin: 'o extra da chuva',
};

const dentro = (n: unknown, k: CampoNumerico): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= LIMITES_DO_TEMPO[k].min && n <= LIMITES_DO_TEMPO[k].max;

/** A linha da loja (`tempo_loja_ajuste`, snake_case) → os ajustes; sem linha (ou valor fora da régua), o padrão de cada um. */
export function ajustesDaLinha(x: any | null | undefined): AjustesDoTempo {
  if (!x) return { ...AJUSTES_DO_TEMPO_PADRAO };
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  const margem = num(x.margem_min);
  const minimo = num(x.minimo_min);
  const maximo = num(x.maximo_min);
  const chuva = num(x.extra_chuva_min);
  const maximoMin = dentro(maximo, 'maximoMin') ? maximo : AJUSTES_DO_TEMPO_PADRAO.maximoMin;
  return {
    margemMin: dentro(margem, 'margemMin') ? margem : AJUSTES_DO_TEMPO_PADRAO.margemMin,
    minimoMin: dentro(minimo, 'minimoMin') && minimo < maximoMin ? minimo : null,
    maximoMin,
    extraChuvaMin: dentro(chuva, 'extraChuvaMin') ? chuva : AJUSTES_DO_TEMPO_PADRAO.extraChuvaMin,
    avisoNoInicio: x.aviso_no_inicio === true,
  };
}

/** O mínimo que vale: o da loja; sem ele, o tempo configurado − 10 (nunca abaixo de 5); sem configurado, 20. */
export function minimoQueVale(aj: AjustesDoTempo, configuradoMin: number | null): number {
  if (aj.minimoMin != null) return aj.minimoMin;
  return configuradoMin != null ? Math.max(5, configuradoMin - PRAZO.minimoAbaixoDoConfigurado) : PRAZO.minimoSemConfigurado;
}

const paraCima5 = (n: number) => Math.ceil(n / 5) * 5;

/**
 * O extra da chuva que entra na conta: só com a chuva confirmada, e só a parte que o trajeto ainda não mostra. Com o trajeto
 * MEDIDO agora (as entregas recentes), a lentidão da chuva já está nele — `lentidaoNoTrajetoMin` (recente − o normal da hora)
 * desconta do extra, para a chuva não contar duas vezes (dúvida do dono, 06/12). No começo da chuva as entregas recentes ainda
 * são as do seco: o extra entra inteiro. Trajeto estimado ou do histórico: lentidão 0, o extra inteiro.
 */
export function extraDaChuvaQueEntra(chovendo: boolean, extraChuvaMin: number, lentidaoNoTrajetoMin = 0): number {
  if (!chovendo) return 0;
  const jaNoTrajeto = Number.isFinite(lentidaoNoTrajetoMin) ? Math.max(0, lentidaoNoTrajetoMin) : 0;
  return Math.max(0, extraChuvaMin - jaNoTrajeto);
}

/**
 * A conta do prazo (D1): preparo + trajeto + [o extra da chuva que entra — `extraDaChuvaQueEntra`] + a margem, arredondada para
 * cima de 5 em 5, nunca abaixo do mínimo nem acima do máximo (o máximo vence: acima dele vai a sugestão de pausar ao gerente — D8).
 * A demanda entra pelo preparo (com a cozinha cheia, o maior entre o medido e a curva) e SOMA com a chuva, até o máximo.
 */
export function prazoDaConta(e: {
  preparoMin: number;
  trajetoMin: number;
  chovendo: boolean;
  ajustes: AjustesDoTempo;
  configuradoMin: number | null;
  /** Quanto o trajeto medido agora está acima do normal da hora (só com o trajeto recente; senão 0). */
  lentidaoNoTrajetoMin?: number;
}): number {
  const chuva = extraDaChuvaQueEntra(e.chovendo, e.ajustes.extraChuvaMin, e.lentidaoNoTrajetoMin);
  const bruto = paraCima5(e.preparoMin + e.trajetoMin + chuva + e.ajustes.margemMin);
  return Math.min(e.ajustes.maximoMin, Math.max(minimoQueVale(e.ajustes, e.configuradoMin), bruto));
}

/** Os campos que a rota da F2b aceita (V158): o resto é 400 com o motivo, antes de gravar. */
export const CAMPOS_DOS_AJUSTES = ['margemMin', 'minimoMin', 'maximoMin', 'extraChuvaMin', 'avisoNoInicio'] as const;
/** Os "publicar" existem na tabela (mig 561), mas só valem da F3/F4 em diante: a F2b recusa, para não ligar algo que não age. */
export const CAMPOS_DA_PUBLICACAO = ['publicarCardapio', 'publicarIfood', 'publicar99', 'publicarAnotaai'] as const;

export type ConferenciaDosAjustes = { novos: AjustesDoTempo; mudou: (keyof AjustesDoTempo)[] };

/**
 * Confere o corpo do salvar (só leitura — nenhuma gravação aqui, V86): só os campos conhecidos, cada um na régua; o ausente
 * mantém o de antes (V16); "Avisar no início" liga só com a curva pronta (desligar, sempre). Devolve os ajustes novos e o que
 * mudou (vazio = nada a gravar).
 */
export function conferirAjustesDoTempo(dto: unknown, antes: AjustesDoTempo, curvaPronta: boolean): ConferenciaDosAjustes {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Mande os ajustes do tempo estimado.');
  const corpo = dto as Record<string, unknown>;
  for (const k of Object.keys(corpo)) {
    if ((CAMPOS_DA_PUBLICACAO as readonly string[]).includes(k)) {
      throw new BadRequestException('Publicar o prazo automático ainda não está disponível: por enquanto o Regem só calcula, em modo sombra.');
    }
    if (!(CAMPOS_DOS_AJUSTES as readonly string[]).includes(k)) throw new BadRequestException(`Ajuste desconhecido: "${k}".`);
  }
  const novos: AjustesDoTempo = { ...antes };
  for (const k of ['margemMin', 'maximoMin', 'extraChuvaMin'] as const) {
    if (!(k in corpo)) continue;
    const v = corpo[k];
    if (!dentro(v, k)) throw new BadRequestException(`Use de ${LIMITES_DO_TEMPO[k].min} a ${LIMITES_DO_TEMPO[k].max} min em ${ROTULO[k]}.`);
    novos[k] = v;
  }
  if ('minimoMin' in corpo) {
    const v = corpo.minimoMin;
    if (v === null) novos.minimoMin = null;
    else if (!dentro(v, 'minimoMin')) throw new BadRequestException(`Use de ${LIMITES_DO_TEMPO.minimoMin.min} a ${LIMITES_DO_TEMPO.minimoMin.max} min no mínimo (ou deixe vazio para o padrão).`);
    else novos.minimoMin = v;
  }
  if (novos.minimoMin != null && novos.minimoMin >= novos.maximoMin) throw new BadRequestException('O mínimo precisa ser menor que o máximo.');
  if ('avisoNoInicio' in corpo) {
    const liga = exigirBooleano(corpo.avisoNoInicio, 'avisoNoInicio');
    if (liga && !antes.avisoNoInicio && !curvaPronta) {
      throw new BadRequestException('"Avisar no início" liga quando a curva da carga desta loja estiver pronta (4 semanas de pedidos).');
    }
    novos.avisoNoInicio = liga;
  }
  const mudou = (Object.keys(novos) as (keyof AjustesDoTempo)[]).filter((k) => novos[k] !== antes[k]);
  return { novos, mudou };
}

// ── a chuva ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quanto vale um toque no "Está chovendo" (o protótipo: 2 h; apertar de novo estende). */
export const CHUVA_VALE_MIN = 120;

export type FonteDaChuva = 'botao' | 'inmet';

export type MarcaDeChuva = {
  id: string;
  inicio: Date;
  ate: Date;
  fim: Date | null;
  fonte: FonteDaChuva;
};

/** A marca vale AGORA: começou, não venceu e ninguém disse "Parou de chover". */
export function chuvaVale(m: Pick<MarcaDeChuva, 'inicio' | 'ate' | 'fim'> | null | undefined, agora: Date): boolean {
  if (!m) return false;
  const t = agora.getTime();
  return m.inicio.getTime() <= t && t < m.ate.getTime() && (m.fim == null || t < m.fim.getTime());
}

// ── a causa do episódio ──────────────────────────────────────────────────────────────────────────────────────────────────

export const CAUSAS_DO_EPISODIO = ['faltou_gente', 'equipamento', 'insumo', 'chuva', 'evento', 'outra'] as const;
export type CausaDoEpisodio = (typeof CAUSAS_DO_EPISODIO)[number];
/** Os tipos que pedem causa (o protótipo): a medida suspeita é do canal, não da cozinha. */
export const TIPOS_COM_CAUSA = ['alta_demanda', 'atraso_fora_padrao', 'demanda_acima', 'demanda_abaixo_pico'] as const;
export const CAUSA_TEXTO_MAX = 200;

/** Confere o corpo do "Anotar a causa" (V158): `causa` da lista e `texto` opcional, até 200 letras, obrigatório em "Outra". */
export function conferirCausa(dto: unknown, tipo: string): { causa: CausaDoEpisodio; texto: string | null } {
  if (!(TIPOS_COM_CAUSA as readonly string[]).includes(tipo)) throw new BadRequestException('Este tipo de episódio não pede causa.');
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Escolha o que aconteceu.');
  const corpo = dto as Record<string, unknown>;
  for (const k of Object.keys(corpo)) if (k !== 'causa' && k !== 'texto') throw new BadRequestException(`Campo desconhecido: "${k}".`);
  const causa = corpo.causa;
  if (typeof causa !== 'string' || !(CAUSAS_DO_EPISODIO as readonly string[]).includes(causa)) throw new BadRequestException('Escolha o que aconteceu.');
  const bruto = corpo.texto;
  if (bruto != null && typeof bruto !== 'string') throw new BadRequestException('O texto da causa precisa ser um texto.');
  const texto = String(bruto ?? '').trim();
  if (texto.length > CAUSA_TEXTO_MAX) throw new BadRequestException(`Conte o que houve em até ${CAUSA_TEXTO_MAX} letras.`);
  if (causa === 'outra' && !texto) throw new BadRequestException('Conte o que houve quando a causa é "Outra".');
  return { causa: causa as CausaDoEpisodio, texto: texto || null };
}
