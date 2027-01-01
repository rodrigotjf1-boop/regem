// AS CONTAS DO ENTREGADOR DE FORA (EF1) — iguais às do script do protótipo `mockups/regem-entregador-de-fora.html` (`viagem`, `plano`,
// `ofertas`, `melhor`, `sitC`, `proposta`, `aTempo`, `daCasa`, `vira`). Funções puras: quem lê o banco é `da-casa.service.ts`.
//
// O tempo anda em MINUTOS INTEIROS desde 1970 (`noMinuto`), e o dinheiro em CENTAVOS INTEIROS. Nada aqui chama a rede.
//
// Duas respostas que o protótipo não desenhou, e que a loja de verdade pede: "não sei" (falta a hora de volta de alguém, a distância ou a
// hora prometida: nenhuma proposta nasce disso) e "ninguém a tempo" (nem o de fora chega na hora).

/** O minuto de um instante. */
export const noMinuto = (d: Date | string | number): number => Math.floor(new Date(d).getTime() / 60_000);
export const doMinuto = (m: number): Date => new Date(m * 60_000);

/** O ritmo de uma viagem: os minutos fixos (sair, achar a porta) e os minutos de cada quilômetro. */
export type Ritmo = { fixo: number; porKm: number };
/** O do protótipo. Vale enquanto a loja não tem entregas medidas que bastem. */
export const RITMO_PADRAO: Ritmo = { fixo: 4, porKm: 2.6 };

/** Quantos minutos da loja até a porta do cliente, indo direto. */
export const viagem = (km: number, r: Ritmo = RITMO_PADRAO): number => Math.round(r.fixo + km * r.porKm);
/** Na porta do cliente: entregar e sair. */
export const NA_PORTA = 3;

/** Alguém da casa. `volta`: o minuto em que fica livre na loja; nulo = não dá para saber. */
export type DaCasa = { id: string; nome: string; lojaId: string; volta: number | null; faltou?: boolean };

export type Pronto = {
  id: string;
  lojaId: string;
  /** O minuto em que ficou pronto. */
  pronto: number;
  /** O minuto prometido ao cliente; nulo = a loja não informou. */
  prometido: number | null;
  /** Da loja até o cliente; nulo = o endereço não foi achado no mapa. */
  km: number | null;
  /** Falta receber na porta: só vai com os da casa (EF-5). */
  receber: boolean;
  /** Pedido de outro aplicativo que a loja entrega: ocupa o entregador, e nunca vai com o de fora. */
  deFora: boolean;
};

/** Quem da casa leva, quando sai e quando chega. */
export type Plano = { quem: string; sai: number; chega: number; ok: boolean; atraso: number };

const semHoraPorUltimo = (a: Pronto, b: Pronto): number =>
  (a.prometido ?? Number.MAX_SAFE_INTEGER) - (b.prometido ?? Number.MAX_SAFE_INTEGER) || a.pronto - b.pronto || (a.id < b.id ? -1 : 1);

/**
 * Quem da casa leva cada pedido: pela hora prometida, o que volta primeiro. Só conta quem chega a tempo; senão, o entregador continua livre
 * para o seguinte. Quem faltou e quem não se sabe quando volta ficam de fora. Pedido sem distância não entra (não há viagem a somar); o sem
 * hora prometida fica por último, com quem estiver livre.
 */
export function plano(agora: number, casa: readonly DaCasa[], pedidos: readonly Pronto[], ritmo: Ritmo = RITMO_PADRAO): Map<string, Plano> {
  const livre = new Map<string, number>();
  for (const e of casa) if (!e.faltou && e.volta != null) livre.set(e.id, Math.max(agora, e.volta));
  const saida = new Map<string, Plano>();
  for (const p of [...pedidos].sort(semHoraPorUltimo)) {
    if (p.km == null) continue;
    const e = casa
      .filter((x) => x.lojaId === p.lojaId && livre.has(x.id))
      .sort((a, b) => livre.get(a.id)! - livre.get(b.id)! || (a.id < b.id ? -1 : 1))[0];
    if (!e) continue;
    const sai = livre.get(e.id)!;
    const ida = viagem(p.km, ritmo);
    const chega = sai + ida;
    const ok = p.prometido == null || chega <= p.prometido;
    saida.set(p.id, { quem: e.id, sai, chega, ok, atraso: p.prometido == null ? 0 : chega - p.prometido });
    if (ok) livre.set(e.id, sai + 2 * ida + NA_PORTA);
  }
  return saida;
}

/** O preço que um serviço deu para um pedido. `naLoja`: o minuto em que chega à loja; nulo = o serviço não diz. */
export type Preco = { id: string; servico: string; naLoja: number | null; chega: number; centavos: number; /** O serviço não diz a hora de chegar: a conta é do Regem. */ estimada?: boolean };
export type Oferta = Preco & { ok: boolean; cabe: boolean };

/** Como a loja escolhe entre os serviços que chegam a tempo: o que cobra menos, ou o que chega antes. */
export type Escolha = 'barato' | 'primeiro';
/** Os preços, do mais barato ao mais caro (ou do que chega antes ao que chega depois): se chega a tempo e se cabe no teto do pedido. */
export function ofertas(p: Pick<Pronto, 'prometido'>, precos: readonly Preco[], teto: number, escolha: Escolha = 'barato'): Oferta[] {
  const peloPreco = (a: Oferta, b: Oferta): number => a.centavos - b.centavos || a.chega - b.chega;
  const pelaHora = (a: Oferta, b: Oferta): number => a.chega - b.chega || a.centavos - b.centavos;
  return precos
    .map((q) => ({ ...q, ok: p.prometido != null && q.chega <= p.prometido, cabe: q.centavos <= teto }))
    .sort((a, b) => (escolha === 'primeiro' ? pelaHora(a, b) : peloPreco(a, b)) || (a.servico < b.servico ? -1 : 1));
}
/** O primeiro, na ordem que a loja escolheu, que chega a tempo e cabe no teto (EF-2). */
export const melhor = (of: readonly Oferta[]): Oferta | null => of.find((o) => o.ok && o.cabe) ?? null;

/** Quantos minutos um entregador de fora leva até a loja, enquanto ela não tem corridas que bastem para dizer. */
export const ATE_A_LOJA_PADRAO = 15;
/** Com quantas corridas medidas a loja tem o tempo dela. */
export const CORRIDAS_QUE_BASTAM = 5;
/** Do chamado até pegar o pedido, pela mediana das corridas desta loja com o serviço que não diz a hora de chegar. */
export const minutosAteALoja = (medidas: readonly number[]): number => {
  const v = medidas.filter((m) => Number.isFinite(m) && m >= 0);
  return v.length < CORRIDAS_QUE_BASTAM ? ATE_A_LOJA_PADRAO : Math.max(1, Math.round(mediana(v)));
};
/** O minuto em que chega a cada porta, na ordem: a da loja até a primeira, e de uma à seguinte com a espera na porta. `ate`: quando pega o pedido. */
export function chegadas(ate: number, daLoja: number, entre: readonly number[], ritmo: Ritmo = RITMO_PADRAO): number[] {
  const v = [ate + viagem(daLoja, ritmo)];
  for (const km of entre) v.push(v[v.length - 1] + NA_PORTA + Math.round(km * ritmo.porKm));
  return v;
}

/** Um pedido que pode dividir a corrida: o bairro já normalizado, a hora prometida, a distância da loja e o minuto em que o serviço chega nela. */
export type ParaJuntar = { id: string; bairro: string; prometido: number; km: number; naLoja: number };
/** Os dois, na ordem das portas, com a hora de cada um. */
export type OsDois = { ids: [string, string]; naLoja: number; chega: [number, number] };

/**
 * Os pares do mesmo bairro em que os DOIS chegam a tempo (EF-6), cada pedido num par só. Pela hora prometida: cada um se junta ao primeiro
 * vizinho que dá certo. Das duas ordens das portas, a que deixa os dois a tempo e acaba antes (no mesmo minuto, a de menos quilômetros).
 * `entre`: os quilômetros de uma porta à outra.
 */
export function juntar(pedidos: readonly ParaJuntar[], entre: (a: string, b: string) => number | null, ritmo: Ritmo = RITMO_PADRAO): OsDois[] {
  const naOrdem = (a: ParaJuntar, b: ParaJuntar): OsDois | null => {
    const km = entre(a.id, b.id);
    if (km == null) return null;
    const naLoja = Math.max(a.naLoja, b.naLoja);
    const [x, y] = chegadas(naLoja, a.km, [km], ritmo);
    return x <= a.prometido && y <= b.prometido ? { ids: [a.id, b.id], naLoja, chega: [x, y] } : null;
  };
  const sai: OsDois[] = [];
  const livres = [...pedidos].filter((p) => p.bairro).sort((a, b) => a.prometido - b.prometido || (a.id < b.id ? -1 : 1));
  while (livres.length > 1) {
    const a = livres.shift()!;
    for (const b of livres.filter((x) => x.bairro === a.bairro)) {
      // O caminho entre as portas é o mesmo nas duas ordens: a de menos quilômetros é a que começa pela mais perto da loja.
      const ordens = [a, b].sort((x, y) => x.km - y.km);
      const [melhorOrdem] = [naOrdem(ordens[0], ordens[1]), naOrdem(ordens[1], ordens[0])].filter((x): x is OsDois => !!x).sort((x, y) => x.chega[1] - y.chega[1]);
      if (!melhorOrdem) continue;
      sai.push(melhorOrdem);
      livres.splice(livres.indexOf(b), 1);
      break;
    }
  }
  return sai;
}
/** Quanto os dois custam separados: o mais barato de cada um entre os que chegam a tempo e cabem no teto. Nulo: um deles não tem como ir sozinho. */
export function separados(de: readonly (readonly Oferta[])[]): number | null {
  let soma = 0;
  for (const of of de) {
    const servem = of.filter((o) => o.ok && o.cabe).map((o) => o.centavos);
    if (!servem.length) return null;
    soma += Math.min(...servem);
  }
  return soma;
}

/**
 * A situação de um pedido pronto:
 *  • `casa`: vai com os da casa (chegam a tempo, ou falta receber, ou é de outro aplicativo);
 *  • `nao_sei`: falta um dado, e o Regem diz que não sabe;
 *  • `espera`: ninguém da casa chega a tempo, e ainda não deu o tempo do ajuste "Pedido pronto há";
 *  • `sem_preco`: é a hora de pedir o preço;
 *  • `fora`: um de fora chega a tempo e cabe no teto;
 *  • `teto`: o de fora chega a tempo, e passa do teto;
 *  • `tarde`: nem o de fora chega a tempo.
 */
export type Situacao = 'casa' | 'nao_sei' | 'espera' | 'sem_preco' | 'fora' | 'teto' | 'tarde';
/** O dado que falta: a hora de volta de alguém, a distância, ou a hora prometida. */
export type Falta = 'volta' | 'distancia' | 'hora';

export type OndeVai = { situacao: Situacao; falta: Falta | null };

/** Os pedidos que ainda precisam da resposta dos da casa: sem preço nenhum envolvido. */
export function semOsDeFora(agora: number, p: Pronto, c: Plano | undefined, casa: readonly DaCasa[], espera: number): OndeVai {
  const so = (situacao: Situacao, falta: Falta | null = null): OndeVai => ({ situacao, falta });
  if (p.receber || p.deFora) return so('casa');
  if (p.prometido == null) return so('nao_sei', 'hora');
  if (p.km == null) return so('nao_sei', 'distancia');
  if (c?.ok) return so('casa');
  // Alguém da loja está na rua e não se sabe quando volta: ele podia chegar a tempo. Sem isso, nenhuma proposta (e nenhum preço pedido).
  if (casa.some((e) => e.lojaId === p.lojaId && !e.faltou && e.volta == null)) return so('nao_sei', 'volta');
  return agora - p.pronto < espera ? so('espera') : so('sem_preco');
}

/** A situação com os preços que já chegaram. */
export function ondeVai(antes: OndeVai, of: readonly Oferta[]): OndeVai {
  if (antes.situacao !== 'sem_preco' || !of.length) return antes;
  if (melhor(of)) return { situacao: 'fora', falta: null };
  return { situacao: of.some((o) => o.ok) ? 'teto' : 'tarde', falta: null };
}

/** A ordem da lista: o que pede uma pessoa primeiro; dentro dela, a hora prometida. */
export const ORDEM: Readonly<Record<Situacao, number>> = { fora: 0, sem_preco: 1, teto: 2, tarde: 3, nao_sei: 4, espera: 5, casa: 6 };

// ── a hora em que cada um volta para a loja ─────────────────────────────────────────────

/** Uma volta pela rua: as distâncias de cada pedaço, na ordem (até a 1ª porta, entre as portas, e da última até a loja). */
export function minutosDaVolta(pedacos: readonly number[], portas: number, ritmo: Ritmo = RITMO_PADRAO): number {
  // Os minutos fixos contam uma vez só, na saída: o resto é caminho, e cada porta tem a sua espera.
  return Math.round((portas ? ritmo.fixo : 0) + pedacos.reduce((t, km) => t + km * ritmo.porKm, 0) + portas * NA_PORTA);
}

export type NaRua = {
  /** O minuto em que saiu com os pedidos que ainda estão com ele. */
  saiu: number | null;
  /** As distâncias da volta inteira, desde a loja. Nulo: um endereço não foi achado. */
  daLoja: number[] | null;
  /** As distâncias do que falta, desde onde ele está agora. Nulo: sem a posição do app. */
  daqui: number[] | null;
  portas: number;
};

/**
 * A hora em que ele fica livre na loja. Com a posição do app, pelo que falta do caminho; sem ela, pela hora em que saiu e pelo tempo que as
 * entregas daquela distância costumam levar NESTA loja (`medido`). Sem uma coisa nem outra, nulo: "não sei a que horas volta".
 */
export function volta(agora: number, r: NaRua, medido: Ritmo | null): { em: number; como: 'posicao' | 'historia' } | null {
  if (r.daqui) return { em: agora + minutosDaVolta(r.daqui, r.portas, medido ?? RITMO_PADRAO), como: 'posicao' };
  if (r.saiu == null || !r.daLoja || !medido) return null;
  // A conta já passou: pelo costume da loja, ele já está de volta.
  return { em: Math.max(agora, r.saiu + minutosDaVolta(r.daLoja, r.portas, medido)), como: 'historia' };
}

// ── o ritmo medido na loja ───────────────────────────────────────────────────────

/** Entregas medidas que bastam para a loja ter o ritmo dela. */
export const ENTREGAS_QUE_BASTAM = 20;
const RITMO_NO_MINIMO = 1.2;
const RITMO_NO_MAXIMO = 8;

export const mediana = (v: readonly number[]): number => {
  const o = [...v].sort((a, b) => a - b);
  const m = o.length >> 1;
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
};

/**
 * O ritmo desta loja, pelas entregas que têm a hora de verdade da porta (`tempo-estimado.regras.ts` › `entregaReal`) e uma parada só: a
 * mediana dos minutos de cada quilômetro, tirados os fixos. Menos de 20 entregas: nulo, e a loja usa o ritmo padrão só para quem está nela.
 */
export function ritmoMedido(entregas: readonly { km: number; min: number }[]): Ritmo | null {
  const v = entregas
    .filter((e) => Number.isFinite(e.km) && Number.isFinite(e.min) && e.km >= 0.3 && e.min > 0)
    .map((e) => Math.max(0, e.min - RITMO_PADRAO.fixo) / e.km);
  if (v.length < ENTREGAS_QUE_BASTAM) return null;
  const porKm = Math.min(RITMO_NO_MAXIMO, Math.max(RITMO_NO_MINIMO, mediana(v)));
  return { fixo: RITMO_PADRAO.fixo, porKm: Math.round(porKm * 100) / 100 };
}

// ── quem conta como "da casa" agora ─────────────────────────────────────────────────

/** O que o Regem viu de um entregador hoje. Os minutos são os de `noMinuto`. */
export type Sinais = {
  faltou: boolean;
  /** O turno da Escala que cobre agora. */
  turno: { de: number; ate: number } | null;
  presente: boolean;
  /** Com pedido na rua. */
  emRota: boolean;
  /** A última vez que apareceu hoje: a posição do app, a entrada no ponto ou uma entrega feita. */
  visto: number | null;
};
/** Sem aparecer este tempo depois do começo do turno, e sem ninguém marcar a presença: não se sabe se veio. */
export const SEM_SINAL_MIN = 30;
/** Quem não está na Escala e fez entrega há pouco conta: a loja chamou alguém por fora da grade. */
export const VISTO_HA_POUCO_MIN = 120;

/** `sim`: conta. `faltou`: aparece como faltou. `nao_sei`: está na Escala, e nada mostra que veio. `nao`: não aparece. */
export function contaHoje(agora: number, s: Sinais): 'sim' | 'faltou' | 'nao_sei' | 'nao' {
  // Quem está na rua está trabalhando, mesmo com a falta marcada por engano.
  if (s.emRota) return 'sim';
  if (s.faltou) return 'faltou';
  const haPouco = s.visto != null && agora - s.visto <= VISTO_HA_POUCO_MIN;
  if (!s.turno) return haPouco ? 'sim' : 'nao';
  if (s.presente || (s.visto != null && s.visto >= s.turno.de - 60)) return 'sim';
  return agora - s.turno.de < SEM_SINAL_MIN ? 'sim' : 'nao_sei';
}

// ── quanto custa: o de fora e o da casa ───────────────────────────────────────────

/** O da casa, por entrega: a diária das noites mais o valor de cada entrega, dividido pelas entregas que ele fez. Nulo sem entrega. */
export const daCasa = (noites: number, diaria: number, entregas: number, porEntrega: number): number | null =>
  entregas > 0 ? Math.round((noites * diaria + entregas * porEntrega) / entregas) : null;

/**
 * A partir de quantas corridas numa noite um a mais da casa (a diária e o valor de cada entrega) sai mais barato. Nulo: o de fora custa
 * igual ou menos que o valor de uma entrega do da casa, e nunca vale.
 */
export const vira = (diaria: number, medioDeFora: number, porEntrega: number): number | null =>
  medioDeFora > porEntrega ? Math.floor(diaria / (medioDeFora - porEntrega)) + 1 : null;

/** Quantas semanas de corridas para comparar. */
export const SEMANAS_QUE_BASTAM = 4;
