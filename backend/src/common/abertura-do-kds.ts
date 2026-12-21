// COMO CADA KDS ABRE (pedido do dono, 02/12/2026): em Configurações › Produção & KDS › "Telas de KDS", o presidente (e o
// gerente com a permissão `kds_abertura` liberada) escolhe, para cada KDS cadastrado, como a tela carrega ao iniciar. Só as
// opções que a tela do KDS JÁ TEM no ⚙ e no topo — nenhuma configuração nova ("se criei uma configuração que não existe, ela
// não deve ser criada; o KDS já está pronto"). Fica no servidor (`kds_tela_ajuste.abertura`, mig 547), vale para qualquer
// aparelho que opere aquele KDS e chega pela rede: a lista das telas (quem está logado) e a fila do KDS físico (token).
//
// • O que cada tipo de tela tem: o despacho e a entrega não têm "por pedido / por item", "itens iguais", o resumo nem o
//   filtro de etapa (o despacho sempre soma os itens; a entrega mostra só as senhas) — a gaveta não oferece, e o servidor
//   recusa o que não vale para o tipo do KDS (V158).
// • Salvar soma ao que estava (campo ausente fica como está — V16), lido e gravado com a linha travada (V82). Grava SÓ o
//   escolhido, também na primeira vez (ERR-1301): na opção sem escolha, vale o que o aparelho guardou — é o que a gaveta diz
//   ("o resto, como cada aparelho escolher"). Antes o servidor exigia todas, e a 1ª configuração com uma opção só recusava.
// • `null` = "Deixar o aparelho escolher": a tela volta a abrir como hoje (as escolhas guardadas no próprio aparelho).
// A tela (`frontend/src/lib/abertura-do-kds.ts`) tem as MESMAS opções; o check:kds compara as duas.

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
/** O que fica gravado e o que a tela recebe: as escolhas + quem salvou e quando (do servidor, nunca da tela). */
export type AberturaDoKds = AberturaEscolhida & { em: string; por: string | null };

export const CAMPOS_DA_ABERTURA = Object.keys(OPCOES_DA_ABERTURA) as CampoDaAbertura[];
const SO_DO_PREPARO: CampoDaAbertura[] = ['etapa', 'ver', 'itensIguais', 'resumo'];

/**
 * As opções que valem para o tipo de tela (`escopo` do KDS): despacho e entrega sem as quatro do preparo; a entrega (só as
 * senhas) também não divide a tela.
 */
export function camposDoTipo(escopo: string | null | undefined): CampoDaAbertura[] {
  if (escopo === 'despacho' || escopo === 'entrega')
    return CAMPOS_DA_ABERTURA.filter((c) => !SO_DO_PREPARO.includes(c) && !(escopo === 'entrega' && c === 'dividir'));
  return [...CAMPOS_DA_ABERTURA];
}

const valeNoCampo = (c: CampoDaAbertura, v: unknown): boolean => typeof v === 'string' && (OPCOES_DA_ABERTURA[c] as readonly string[]).includes(v);

/**
 * O que está gravado → o que a tela recebe: só os campos do tipo de tela, só valores conhecidos (o KDS que mudou de tipo
 * depois de configurado não leva o que não vale mais). Sem nada gravado (ou gravado torto) = `null` (a tela abre como hoje).
 */
export function aberturaDoKds(escopo: string | null | undefined, salvo: unknown): AberturaDoKds | null {
  if (!salvo || typeof salvo !== 'object' || Array.isArray(salvo)) return null;
  const s = salvo as Record<string, unknown>;
  const r: Record<string, unknown> = {};
  for (const c of camposDoTipo(escopo)) if (valeNoCampo(c, s[c])) r[c] = s[c];
  if (!Object.keys(r).length) return null;
  return { ...(r as AberturaEscolhida), em: typeof s.em === 'string' ? s.em : '', por: typeof s.por === 'string' && s.por ? s.por : null };
}

/**
 * O que veio da tela para salvar (V158: só os campos que a gaveta manda, cada um com um valor da lista; o resto recusa com o
 * motivo, antes de gravar). `{ abertura: null }` = deixar o aparelho escolher.
 */
export function lerAberturaDoKds(
  dto: unknown,
  escopo: string | null | undefined,
): { ok: true; abertura: AberturaEscolhida | null } | { ok: false; erro: string } {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto) || !('abertura' in dto)) return { ok: false, erro: 'Mande como esta tela abre.' };
  const extras = Object.keys(dto).filter((k) => k !== 'abertura');
  if (extras.length) return { ok: false, erro: `Campo desconhecido: ${extras.join(', ')}.` };
  const corpo = (dto as any).abertura;
  if (corpo === null) return { ok: true, abertura: null };
  if (typeof corpo !== 'object' || Array.isArray(corpo)) return { ok: false, erro: 'Mande como esta tela abre.' };
  const doTipo = camposDoTipo(escopo);
  const abertura: AberturaEscolhida = {};
  for (const [k, v] of Object.entries(corpo)) {
    if (!(CAMPOS_DA_ABERTURA as string[]).includes(k)) return { ok: false, erro: `Opção desconhecida: ${k}.` };
    const c = k as CampoDaAbertura;
    if (!doTipo.includes(c)) return { ok: false, erro: `A opção "${ROTULO_DO_CAMPO[c]}" não vale para o KDS de ${escopo}.` };
    if (!valeNoCampo(c, v)) return { ok: false, erro: `Valor inválido em "${ROTULO_DO_CAMPO[c]}".` };
    (abertura as Record<string, unknown>)[c] = v;
  }
  return { ok: true, abertura };
}

/** Os nomes das opções como a tela do KDS escreve (nas recusas e na auditoria). */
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

/** As escolhas, sem o "quem salvou e quando" (que é do servidor e se refaz a cada gravação). */
export function semCarimbo(a: AberturaDoKds): AberturaEscolhida {
  const { em: _em, por: _por, ...escolhas } = a;
  return escolhas;
}

/** O que mudou entre duas configurações (para a auditoria): campo, de e para. */
export function mudancasDaAbertura(
  escopo: string | null | undefined,
  antes: AberturaEscolhida | null,
  depois: AberturaEscolhida | null,
): { campo: CampoDaAbertura; de: string | null; para: string | null }[] {
  return camposDoTipo(escopo)
    .map((c) => ({ campo: c, de: (antes?.[c] as string | undefined) ?? null, para: (depois?.[c] as string | undefined) ?? null }))
    .filter((m) => m.de !== m.para);
}
