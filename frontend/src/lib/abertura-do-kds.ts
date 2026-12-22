// COMO CADA KDS ABRE (pedido do dono, 02/12/2026; mig 547) — o lado da TELA. As MESMAS opções do servidor
// (`backend/src/common/abertura-do-kds.ts`; o check:kds compara as duas), com os rótulos que a tela do KDS escreve no ⚙ e
// no topo. Só opções que a tela já tinha: nada de configuração nova.
//
// • Configurações › Produção & KDS › "Telas de KDS": a gaveta de cada KDS escolhe e salva (presidente; gerente com a
//   permissão "Como cada KDS abre").
// • A tela do KDS aplica ao abrir, ao vivo (o aviso `kds:telas`) e sem rede (a última recebida, guardada no aparelho); na
//   cozinha, mudar essas opções pede a senha de um gerente ou do presidente, e vale até fechar a tela.

export const OPCOES_DA_ABERTURA = {
  canal: ['balcao', 'delivery', 'todos'],
  filtroDelivery: ['todos', 'marketplace', 'digital'],
  filtroBalcao: ['todos', 'pdv', 'mesa', 'totem', 'garcom'],
  etapa: ['todos', 'recebido', 'preparo', 'pronto', 'atrasados'],
  ver: ['pedido', 'item'],
  itensIguais: ['separados', 'somados'],
  dividir: ['inteira', 'dividida'],
  resumo: ['aberto', 'fechado'],
  letra: ['85', '100', '125', '150'],
  tema: ['claro', 'escuro'],
  uso: ['toque', 'teclado'],
  som: ['ligado', 'desligado'],
} as const;

export type CampoDaAbertura = keyof typeof OPCOES_DA_ABERTURA;
export type AberturaEscolhida = { [C in CampoDaAbertura]?: (typeof OPCOES_DA_ABERTURA)[C][number] };
/** O que o servidor manda: as escolhas + quem salvou e quando (para o KDS saber que mudou e dizer quem mudou). */
export type AberturaDoKds = AberturaEscolhida & { em: string; por: string | null };

export const CAMPOS_DA_ABERTURA = Object.keys(OPCOES_DA_ABERTURA) as CampoDaAbertura[];
const SO_DO_PREPARO: CampoDaAbertura[] = ['etapa', 'ver', 'itensIguais', 'resumo'];

/**
 * As opções que valem para o tipo de tela: o despacho e a entrega não têm por item, itens iguais, resumo nem etapa; a entrega
 * (só as senhas) também não divide a tela.
 */
export function camposDoTipo(escopo: string | null | undefined): CampoDaAbertura[] {
  if (escopo === 'despacho' || escopo === 'entrega')
    return CAMPOS_DA_ABERTURA.filter((c) => !SO_DO_PREPARO.includes(c) && !(escopo === 'entrega' && c === 'dividir'));
  return [...CAMPOS_DA_ABERTURA];
}

/** Os nomes como a tela do KDS escreve (o mesmo texto do ⚙ e do topo). */
export const ROTULO_DO_CAMPO: Record<CampoDaAbertura, string> = {
  canal: 'Canal',
  filtroDelivery: 'Filtrar delivery',
  filtroBalcao: 'Filtrar balcão / salão',
  etapa: 'Etapa',
  ver: 'Como mostra',
  itensIguais: 'Itens iguais',
  dividir: 'Dividir a tela',
  resumo: 'Resumo de itens',
  letra: 'Tamanho da letra',
  tema: 'Tema',
  uso: 'Forma de uso',
  som: 'Som dos avisos',
};

/** O texto de cada valor, como o botão da tela do KDS. */
export const ROTULO_DO_VALOR: { [C in CampoDaAbertura]: Record<(typeof OPCOES_DA_ABERTURA)[C][number], string> } = {
  canal: { balcao: 'Balcão / Salão', delivery: 'Delivery', todos: 'Tudo' },
  filtroDelivery: { todos: 'Todos', marketplace: 'Marketplaces', digital: 'Cardápios digitais' },
  filtroBalcao: { todos: 'Todos', pdv: 'PDV / Balcão', mesa: 'Mesas / Comandas', totem: 'Totens', garcom: 'Garçom' },
  etapa: { todos: 'Todos', recebido: 'A iniciar', preparo: 'Em preparo', pronto: 'Pronto', atrasados: 'Atrasados' },
  ver: { pedido: 'Por pedido', item: 'Por item' },
  itensIguais: { separados: 'Separados', somados: 'Somados' },
  dividir: { inteira: 'Tela inteira', dividida: 'Pares e ímpares' },
  resumo: { aberto: 'Aberto', fechado: 'Fechado' },
  letra: { '85': '85%', '100': '100%', '125': '125%', '150': '150%' },
  tema: { claro: 'Claro', escuro: 'Escuro' },
  uso: { toque: 'Toque', teclado: 'Teclado' },
  som: { ligado: 'Ligado', desligado: 'Desligado' },
};

/** Como a tela do KDS abre quando ninguém escolheu (os padrões da própria tela) — ponto de partida da gaveta. */
export const ABERTURA_PADRAO: Required<AberturaEscolhida> = {
  canal: 'balcao',
  filtroDelivery: 'todos',
  filtroBalcao: 'todos',
  etapa: 'todos',
  ver: 'pedido',
  itensIguais: 'separados',
  dividir: 'inteira',
  resumo: 'aberto',
  letra: '100',
  tema: 'claro',
  uso: 'toque',
  som: 'ligado',
};

const valeNoCampo = (c: CampoDaAbertura, v: unknown): boolean => typeof v === 'string' && (OPCOES_DA_ABERTURA[c] as readonly string[]).includes(v);

/** O que veio do servidor (ou do aparelho) → só os campos do tipo, só valores conhecidos; nada = `null` (o aparelho escolhe). */
export function lerAbertura(escopo: string | null | undefined, x: unknown): AberturaDoKds | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const s = x as Record<string, unknown>;
  const r: Record<string, unknown> = {};
  for (const c of camposDoTipo(escopo)) if (valeNoCampo(c, s[c])) r[c] = s[c];
  if (!Object.keys(r).length) return null;
  return { ...(r as AberturaEscolhida), em: typeof s.em === 'string' ? s.em : '', por: typeof s.por === 'string' && s.por ? s.por : null };
}

/** O resumo de uma linha da lista ("Tudo · Por item · 125% · Claro"). */
export function resumoDaAbertura(escopo: string | null | undefined, a: AberturaDoKds | null): string {
  if (!a) return 'O aparelho escolhe';
  const partes: string[] = [];
  const add = <C extends CampoDaAbertura>(c: C) => {
    const v = a[c] as (typeof OPCOES_DA_ABERTURA)[C][number] | undefined;
    if (v !== undefined && camposDoTipo(escopo).includes(c)) partes.push((ROTULO_DO_VALOR[c] as Record<string, string>)[v]);
  };
  add('canal');
  if (a.canal !== 'balcao' && a.filtroDelivery && a.filtroDelivery !== 'todos') partes.push(`Delivery: ${ROTULO_DO_VALOR.filtroDelivery[a.filtroDelivery]}`);
  if (a.canal !== 'delivery' && a.filtroBalcao && a.filtroBalcao !== 'todos') partes.push(`Balcão: ${ROTULO_DO_VALOR.filtroBalcao[a.filtroBalcao]}`);
  add('ver');
  if (a.dividir === 'dividida') add('dividir');
  add('letra');
  add('tema');
  return partes.join(' · ');
}

/**
 * O que o CANAL deste KDS recebe (para o aviso da gaveta). Desde 21/12/2026 o canal decide para onde o pedido vai, não só o
 * que a tela mostra — a régua do servidor (`backend/src/common/canal-do-kds.ts`): o balcão é tudo o que não é entrega (o
 * salão, o totem e a retirada também). `null` = recebe os dois.
 */
export function oQueOCanalRecebe(a: AberturaEscolhida): string | null {
  if (a.canal === 'balcao') return 'só os pedidos do balcão, do salão, do totem e da retirada';
  if (a.canal === 'delivery') return 'só as entregas';
  return null;
}

/**
 * Os pedidos que os filtros de DENTRO do canal escondem (o delivery por tipo, o balcão por tipo) — para o aviso da gaveta.
 * Esses filtros só escondem: não mandam o pedido para outro KDS.
 */
export function oQueOFiltroEsconde(a: AberturaEscolhida): string[] {
  const r: string[] = [];
  if (a.canal !== 'balcao' && a.filtroDelivery && a.filtroDelivery !== 'todos')
    r.push(a.filtroDelivery === 'marketplace' ? 'os cardápios digitais' : 'os marketplaces');
  if (a.canal !== 'delivery' && a.filtroBalcao && a.filtroBalcao !== 'todos') r.push(`o balcão e o salão fora de "${ROTULO_DO_VALOR.filtroBalcao[a.filtroBalcao]}"`);
  return r;
}

/** As escolhas sem o "quem salvou e quando". */
export function soAsEscolhas(a: AberturaDoKds | null): AberturaEscolhida {
  if (!a) return {};
  const { em: _em, por: _por, ...escolhas } = a;
  return escolhas;
}

// A cópia da última configuração recebida, guardada no aparelho: a tela que abre SEM rede já abre como o presidente
// configurou (preferência de tela, não dado de negócio — como o resto do ⚙).
const CHAVE_DA_COPIA = (kds: string) => `kds-abertura:${kds}`;
export function lerCopiaDaAbertura(kds: string): AberturaDoKds | null {
  try {
    const s = localStorage.getItem(CHAVE_DA_COPIA(kds));
    return s ? lerAbertura(null, JSON.parse(s)) : null;
  } catch {
    return null;
  }
}
export function guardarCopiaDaAbertura(kds: string, a: AberturaDoKds | null) {
  try {
    if (a) localStorage.setItem(CHAVE_DA_COPIA(kds), JSON.stringify(a));
    else localStorage.removeItem(CHAVE_DA_COPIA(kds));
  } catch {
    /* sem armazenamento: só não abre configurada sem rede */
  }
}
