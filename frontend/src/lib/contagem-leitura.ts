// A leitura de cada produto na tela "Contar" e o aviso depois de salvar — fora do componente para o verificador
// (`npm run check:estoque-telas`) conferir sem navegador. Auditoria do Estoque, rodada 2 (29/11/2026).

/**
 * O intervalo da leitura de um produto (EST-R2-13). Contado marca a marca, a leitura vai da 1ª marca informada à última:
 * `contadoDesde` e `contadoEm`. Antes ia só a hora da última marca, e a venda entre as marcas voltava ao saldo — agora
 * o servidor vê o intervalo e pede a recontagem se algo se moveu nele. Sem marcas, vale a hora do último toque.
 */
export function intervaloDaLeitura(
  marcas: string[],
  digitado: Record<string, string> | undefined,
  marcaEm: Record<string, string> | undefined,
  contadoEm: string | undefined,
): { contadoDesde?: string; contadoEm?: string } {
  if (marcas.length < 2) return { contadoEm };
  const horas = marcas
    .filter((m) => (digitado?.[m] ?? '').trim() !== '' && !!marcaEm?.[m])
    .map((m) => marcaEm![m])
    .sort();
  if (!horas.length) return { contadoEm };
  return { contadoDesde: horas[0], contadoEm: horas[horas.length - 1] };
}

/** O erro do campo "contado" (EST-R3-06): negativo não vale (o servidor recusa); vazio e zero valem. `null` = sem erro. */
export function erroDoContado(valor: string | undefined | null): string | null {
  const s = String(valor ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(',', '.'));
  if (!Number.isFinite(n)) return 'Digite um número.';
  return n < 0 ? 'O contado não pode ser negativo — use 0 se acabou.' : null;
}

export type ItemParaRecontar = {
  itemId: string;
  motivo: 'leitura_mais_nova' | 'movimento_entre_marcas' | 'movimento_na_hora' | 'movimento_sem_hora' | 'ja_contado' | string;
};

// O RELÓGIO DA CONTAGEM (EST-R3-07, auditoria do Estoque, rodada 3): a hora de cada leitura vinha do aparelho. Com o relógio 35 s
// atrasado, a contagem feita 15 s depois de uma venda chegava com a hora de ANTES dela e a venda descontava duas vezes. A
// contagem devolve a hora do servidor (`agora`); a tela mede a ida e a volta e corrige o próprio relógio pelo meio delas (a mesma
// conta do KDS, `kds-fila.ts` — aqui sem importar, para o verificador carregar este arquivo sozinho).
export type RelogioDaContagem = { desvio: number; incerteza: number };

/** O desvio (servidor − aparelho) pelo meio da ida e volta; a incerteza é metade dela. `null` = sem a hora do servidor. */
export function relogioDaContagem(agoraDoServidor: unknown, enviadoEm: number, recebidoEm: number): RelogioDaContagem | null {
  const s = typeof agoraDoServidor === 'string' ? Date.parse(agoraDoServidor) : NaN;
  if (!Number.isFinite(s) || !Number.isFinite(enviadoEm) || !Number.isFinite(recebidoEm) || recebidoEm < enviadoEm) return null;
  return { desvio: Math.round(s - (enviadoEm + recebidoEm) / 2), incerteza: Math.round((recebidoEm - enviadoEm) / 2) };
}

/** A hora de uma leitura (ISO) no relógio corrigido pelo servidor. */
export function horaDaLeitura(relogio: RelogioDaContagem | null | undefined, agoraDoAparelho: number = Date.now()): string {
  return new Date(agoraDoAparelho + (relogio?.desvio ?? 0)).toISOString();
}

/**
 * A margem que vai ao servidor: a incerteza da medida mais 2 s (o arredondamento e a digitação); sem medida, nada — o servidor
 * usa a margem larga do relógio que não foi corrigido. Venda ou produção dentro da margem pede recontagem.
 */
export function margemDoRelogio(relogio: RelogioDaContagem | null | undefined): number | undefined {
  if (!relogio) return undefined;
  return Math.min(600_000, Math.max(0, Math.round(relogio.incerteza + 2_000)));
}

/**
 * O aviso depois de salvar (EST-R2-12 e EST-R2-13): o produto que ficou SEM ajuste é dito pelo nome, com o porquê — é a
 * hora em que quem contou ainda pode recontar. Sem nada a recontar, o aviso de sempre (movimento durante a contagem).
 */
export function avisoDaContagem(
  r:
    | { recontar?: ItemParaRecontar[]; itensComMovimento?: number; concluida?: boolean; faltam?: number; ajustados?: number; contados?: number; repetida?: boolean }
    | null
    | undefined,
  ajuste: boolean,
  nomeDe: (itemId: string) => string,
): { tipo: 'sucesso' | 'atencao'; texto: string } {
  // GRAVADO × AJUSTE APLICADO (EST-R5-02 da auditoria do Estoque, rodada 5): o reenvio de uma contagem já guardada (a resposta
  // se perdeu) dizia "Contagem salva e estoque ajustado" com zero ajustes. "Estoque ajustado" só com ajuste lançado AGORA; o
  // reenvio diz que já estava salva; sem diferença, que o saldo já batia. Servidor antigo (sem `ajustados`): o texto de sempre.
  // A leitura DIFERENTE da já guardada (`ja_contado`, outro aparelho) não é reenvio: essa não diz "já estava salva".
  const outraLeitura = Array.isArray(r?.recontar) && r!.recontar!.some((x) => x.motivo === 'ja_contado');
  const jaSalva = r?.repetida === true || (r?.contados != null && Number(r.contados) === 0 && r?.ajustados != null && !outraLeitura);
  const ajustouAgora = r?.ajustados == null ? ajuste : Number(r.ajustados) > 0;
  const salva = jaSalva ? 'Esta contagem já estava salva' : 'Contagem salva';
  const salvaPonto = jaSalva
    ? 'Esta contagem já estava salva — nada foi lançado de novo.'
    : !ajuste
      ? 'Contagem salva.'
      : ajustouAgora
        ? 'Contagem salva e estoque ajustado.'
        : 'Contagem salva — o saldo já batia, nada a ajustar.';
  // A CONTAGEM QUE CONTINUA ABERTA (EST-R4-07 da auditoria do Estoque, rodada 4): o servidor guarda cada leitura como progresso e
  // só conclui com todos os produtos contados — dois aparelhos dividem a lista. Antes a 1ª gravação (1 de 2) já concluía e o 2º
  // aparelho recebia "Contagem já concluída". Servidor antigo (sem `concluida`): o aviso de sempre.
  const faltam = r?.concluida === false ? Number(r?.faltam) || 0 : 0;
  const aberta = faltam > 0 ? ` Faltam ${faltam === 1 ? '1 produto' : `${faltam} produtos`}: a contagem continua aberta até todos serem contados.` : '';
  const recontar = Array.isArray(r?.recontar) ? r!.recontar! : [];
  if (recontar.length) {
    const porque = (m: string) =>
      m === 'leitura_mais_nova'
        ? 'outra contagem mais nova já conferiu este produto'
        : m === 'movimento_na_hora'
          ? 'houve venda ou produção na hora da leitura'
          : m === 'movimento_sem_hora'
            ? 'houve venda ou produção depois que a contagem abriu e a leitura veio sem a hora'
            : m === 'ja_contado'
              ? 'já foi contado nesta contagem com outro número'
              : 'houve venda ou produção entre as marcas';
    const partes = recontar.map((x) => `${nomeDe(x.itemId)} (${porque(x.motivo)})`);
    return {
      tipo: 'atencao',
      texto: `${salva}, mas ${recontar.length === 1 ? 'este produto ficou' : `${recontar.length} produtos ficaram`} sem ajuste — conte de novo: ${partes.join('; ')}.${aberta}`,
    };
  }
  const moveram = Number(r?.itensComMovimento) || 0;
  if (ajuste && moveram > 0)
    return {
      tipo: 'atencao',
      texto: `${salva}, mas ${moveram} item(ns) tiveram venda ou produção durante a contagem. O ajuste desses pode estar errado — confira o saldo.${aberta}`,
    };
  if (aberta) return { tipo: 'atencao', texto: `${salvaPonto}${aberta}` };
  return { tipo: 'sucesso', texto: salvaPonto };
}

/**
 * O aviso ao abrir a contagem (EST-R1-75, auditoria do Estoque R1 de 06/12/2026): o produto excluído do estoque fica fora da contagem
 * — antes seguia para contar e a leitura lançava o ajuste no cadastro excluído. A tela diz qual e onde tirá-lo da lista ("Editar" na
 * linha da lista). `null` = nenhum ficou fora (ou servidor antigo, sem `foraDaContagem`).
 */
export function avisoForaDaContagem(fora: unknown): string | null {
  const nomes = Array.isArray(fora)
    ? fora.map((x) => (x && typeof x === 'object' ? String((x as { nome?: unknown }).nome ?? '').trim() : '')).filter(Boolean)
    : [];
  if (!nomes.length) return null;
  const lista = nomes.map((n) => `"${n}"`);
  if (lista.length === 1)
    return `${lista[0]} foi excluído do estoque e ficou fora desta contagem. Para tirá-lo da lista, use "Editar" na linha da lista.`;
  return `${lista.slice(0, -1).join(', ')} e ${lista[lista.length - 1]} foram excluídos do estoque e ficaram fora desta contagem. Para tirá-los da lista, use "Editar" na linha da lista.`;
}

export type ListaGravada = {
  id: string;
  nome: string;
  recorrencia: string;
  diaSemana: number | null;
  diaMes: number | null;
  hora: string | null;
  delegadoId: string | null;
  enviarKds: boolean;
  enviarDashboard: boolean;
  itemIds: string[];
};

/**
 * A lista que o servidor JÁ gravou com esta chave e outro conteúdo (EST-R3-10, rodada 4): o 409 `LISTA_JA_CRIADA` traz em
 * `details.lista` o que ficou gravado — a gaveta mostra esses valores e passa a editar a lista criada. Outro erro: `null`.
 */
export function listaGravadaDoConflito(erro: unknown): ListaGravada | null {
  const e = erro as { status?: number; code?: string; details?: { lista?: Partial<ListaGravada> } } | null;
  const l = e && e.status === 409 && e.code === 'LISTA_JA_CRIADA' ? e.details?.lista : null;
  if (!l || typeof l.id !== 'string' || typeof l.nome !== 'string') return null;
  return {
    id: l.id,
    nome: l.nome,
    recorrencia: String(l.recorrencia ?? 'semanal'),
    diaSemana: l.diaSemana ?? null,
    diaMes: l.diaMes ?? null,
    hora: l.hora ? String(l.hora).slice(0, 5) : null,
    delegadoId: l.delegadoId ?? null,
    enviarKds: l.enviarKds !== false,
    enviarDashboard: l.enviarDashboard !== false,
    itemIds: Array.isArray(l.itemIds) ? l.itemIds.map(String) : [],
  };
}

type LinhaDoHistorico ={ status?: string; itens?: number | string; contados?: number | string; comDiferenca?: number | string };
type SeloDoHistorico = { tom: 'ok' | 'aviso' | 'neutro'; texto: string };

/**
 * A coluna "Diferença" do histórico (EST-R4-07): "tudo conferiu" só quando TODOS os produtos foram contados — antes a contagem
 * de 1 leitura em 2 aparecia "tudo conferiu". Contada em parte e sem diferença: "nenhuma nos contados". Nada contado: `null` (—).
 */
export function diferencaNoHistorico(h: LinhaDoHistorico): SeloDoHistorico | null {
  const itens = Number(h.itens) || 0;
  const contados = Number(h.contados) || 0;
  const comDiferenca = Number(h.comDiferenca) || 0;
  if (comDiferenca > 0) return { tom: 'aviso', texto: `${comDiferenca} produto(s)` };
  if (contados > 0 && contados >= itens) return { tom: 'ok', texto: 'tudo conferiu' };
  if (contados > 0) return { tom: 'neutro', texto: 'nenhuma nos contados' };
  return null;
}

/**
 * A coluna "Situação" do histórico (EST-R4-07): a contagem em andamento diz quantos faltam; a concluída sem todos (a conclusão
 * explícita, como a do Mister) diz quantos ficaram sem contar.
 */
export function situacaoNoHistorico(h: LinhaDoHistorico): SeloDoHistorico {
  const faltam = Math.max(0, (Number(h.itens) || 0) - (Number(h.contados) || 0));
  if (h.status === 'concluida') return faltam > 0 ? { tom: 'aviso', texto: `concluída sem ${faltam}` } : { tom: 'ok', texto: 'concluída' };
  return (Number(h.contados) || 0) > 0 ? { tom: 'aviso', texto: `em andamento · faltam ${faltam}` } : { tom: 'aviso', texto: 'aberta' };
}

/**
 * O que a tela "Contar" já mostra preenchido ao abrir (EST-R4-07): as leituras que esta contagem JÁ guardou — deste ou de outro
 * aparelho. Reenviadas sem mudança, o servidor as reconhece e não ajusta de novo. Produto por marca: o detalhe de cada marca.
 */
export function leiturasGuardadas(
  itens: { itemId: string; contado?: unknown; porMarca?: unknown; marcas?: unknown }[],
  porMarcaNoProduto: (i: { marcas?: unknown }) => string[],
): { contado: Record<string, string>; porMarca: Record<string, Record<string, string>> } {
  const contado: Record<string, string> = {};
  const porMarca: Record<string, Record<string, string>> = {};
  for (const i of itens) {
    if (i.contado == null || i.contado === '' || !Number.isFinite(Number(i.contado))) continue;
    const marcas = porMarcaNoProduto(i);
    const detalhe = i.porMarca && typeof i.porMarca === 'object' ? (i.porMarca as Record<string, unknown>) : null;
    if (marcas.length && detalhe) {
      porMarca[i.itemId] = Object.fromEntries(
        Object.entries(detalhe).filter(([, v]) => Number.isFinite(Number(v))).map(([m, v]) => [m, String(Number(v))]),
      );
    } else if (!marcas.length) contado[i.itemId] = String(Number(i.contado));
  }
  return { contado, porMarca };
}
