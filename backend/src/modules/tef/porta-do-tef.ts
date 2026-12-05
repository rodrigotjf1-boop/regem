import { BadRequestException, ConflictException } from '@nestjs/common';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PORTA DO TEF ACEITA SÓ O QUE A TELA E O AGENTE MANDAM (auditoria do Financeiro, rodada 13 — FIN-R13-01, FIN-R13-02 e a varredura da
// classe). A auditoria passou a chamar a API direto e achou o que a tela nunca manda virando efeito: a cobrança criada com a chave da
// venda A e a comanda B; o resultado com situação desconhecida virando "negado" (e liberando a loja); a forma inválida virando crédito;
// `parcelas: -3`; o simulador com qualquer situação virando "aprovado". As rotas recebiam `dto: any` e o serviço "consertava" o valor
// calado. Agora cada rota lê o corpo por aqui: só os campos que quem chama manda de fato (o PDV — `app/pdv/page.tsx`; o painel —
// `app/tef/page.tsx`; o agente — `backend/scripts/tef-worker.mjs`), cada um com os valores exatos; o resto é 400 (ou 409, quando é a
// tela antiga) com o motivo, ANTES de qualquer gravação. A tabela da varredura (rota × campo × quem manda × regra × teste) está em
// `docs/tef-porta.md`.

/** As formas que vão à maquininha — as mesmas do PDV (`formaDaMaquininha`, `frontend/src/lib/balcao.ts`). */
export const FORMAS_DA_MAQUININHA = ['credito', 'debito', 'pix'] as const;
export type FormaDaMaquininha = (typeof FORMAS_DA_MAQUININHA)[number];

/**
 * Parcelas no crédito: o PDV NÃO oferece parcelamento na maquininha (o corpo da criação é só valor, forma e chave — o
 * `check-balcao.mjs` › "FIN-R13" confere). A MESMA regra dos dois lados (V74): quando o PDV passar a oferecer, os dois mudam juntos.
 * Débito e Pix: sempre 1.
 */
export const PARCELAS_MAXIMAS_NO_CREDITO = 1;
/** O teto de uma cobrança (R$): bem acima de qualquer venda do balcão; acima disso é erro de digitação ou ataque (V109). */
export const VALOR_MAXIMO_DA_COBRANCA = 999_999.99;
/** O teto da reserva do agente por leitura (a rota manda 20; o serviço nunca reserva mais que isto). */
export const LIMITE_MAXIMO_DA_RESERVA = 50;
/** O teto de ids na confirmação do lote (o lote tem no máximo `LIMITE_MAXIMO_DA_RESERVA`). */
const IDS_MAXIMOS_NO_LOTE = 100;

/** Os campos que cada rota aceita — e quem os manda (a tabela inteira em `docs/tef-porta.md`). */
export const CAMPOS_DA_PORTA = {
  /** PDV: `{ valor, forma, chave }`. `parcelas` e `unidadeId` ninguém manda hoje, mas valem com a regra exata. */
  criar: ['valor', 'forma', 'chave', 'parcelas', 'unidadeId'],
  /** PDV (`tefVincular`): `{ comandaId }`. */
  vincular: ['comandaId'],
  /** PDV (tempo esgotado): `{ soPendente: true }`; painel (gestor): `{}`. */
  cancelar: ['soPendente'],
  /** Painel (gestor, só a cobrança do provedor de teste): `{ status }`. */
  simular: ['status'],
  /** Painel: `{ ativo }`. `unidadeId` vale com a regra da loja viva desta empresa. */
  config: ['ativo', 'unidadeId'],
  /** Agente: `?lote=` (o antigo não manda nada). */
  pendentes: ['lote'],
  /** Agente: `{ ids }`. */
  recebido: ['ids'],
  /**
   * Agente: `{ status, nsu, autorizacao, bandeira, mensagem }` (o novo separa só estes — `camposDoResultado`). O ANTIGO manda o resultado
   * cru do provedor: o campo a mais é ignorado (não recusado) — ver `resultadoDaMaquininha`.
   */
  resultado: ['status', 'nsu', 'autorizacao', 'bandeira', 'mensagem'],
} as const;

/** O que a aba do PDV antigo mandava na criação (rodadas 10–11): a resposta certa é "atualize a tela", não "campo não aceito". */
const CAMPOS_DA_TELA_ANTIGA = ['comandaId', 'usarAnterior', 'anterioresConferidas'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

function recusa(message: string, code: string, details?: Record<string, unknown>): BadRequestException {
  return new BadRequestException({ message, code, ...(details ? { details } : {}) });
}

/**
 * O corpo (ou a consulta) é um objeto só com os campos da rota. Ausente vale como vazio (a rota decide o que é obrigatório); campo de
 * fora → 400 `TEF_CAMPO_NAO_ACEITO` com os nomes — nada gravado.
 */
export function soOsCamposDaRota(dto: unknown, rota: keyof typeof CAMPOS_DA_PORTA): Record<string, any> {
  if (dto == null) return {};
  if (typeof dto !== 'object' || Array.isArray(dto)) throw recusa('O corpo da requisição tem de ser um objeto.', 'TEF_CORPO_INVALIDO');
  const aceitos: readonly string[] = CAMPOS_DA_PORTA[rota];
  const fora = Object.keys(dto).filter((k) => !aceitos.includes(k));
  if (fora.length)
    throw recusa(`Campo não aceito nesta rota do TEF: ${fora.join(', ')}. Nada foi gravado.`, 'TEF_CAMPO_NAO_ACEITO', { campos: fora, aceitos });
  return dto as Record<string, any>;
}

/** O id da cobrança na rota: um uuid (antes, um texto qualquer chegava ao banco e voltava 500). */
export function idDaCobranca(id: unknown): string {
  if (!ehUuid(id)) throw recusa('Cobrança inválida.', 'TEF_ID_INVALIDO');
  return id;
}

/**
 * O valor da cobrança, decidido em CENTAVOS (FIN-R14-03, rodada 14): número (o PDV manda `centavos / 100`), finito, que representa
 * centavos EXATOS (a mesma tolerância de ponto flutuante do resto do código, 1e-6 de centavo) — com mais casas, 400 (nada de arredondar
 * calado: R$ 25,999 não vira R$ 26,00) —, de pelo menos 1 centavo e até `VALOR_MAXIMO_DA_COBRANCA`. Antes o "maior que zero" era
 * conferido ANTES do arredondamento: um número positivo abaixo de 1 centavo (0,000000001) passava e gravava uma cobrança de R$ 0,00.
 * Devolve o texto com duas casas.
 */
export function valorDaCobranca(v: unknown): string {
  if (typeof v !== 'number' || !Number.isFinite(v))
    throw recusa('Valor inválido: informe um número maior que zero.', 'TEF_VALOR_INVALIDO');
  const centavos = Math.round(v * 100);
  if (Math.abs(v * 100 - centavos) > 1e-6)
    throw recusa('Valor com mais de duas casas decimais: informe em reais e centavos.', 'TEF_VALOR_INVALIDO');
  if (centavos < 1) throw recusa('Valor inválido: a cobrança é de pelo menos R$ 0,01.', 'TEF_VALOR_INVALIDO');
  if (centavos > Math.round(VALOR_MAXIMO_DA_COBRANCA * 100))
    throw recusa(`Valor acima do limite de uma cobrança na maquininha (R$ ${VALOR_MAXIMO_DA_COBRANCA.toFixed(2)}).`, 'TEF_VALOR_INVALIDO');
  return (centavos / 100).toFixed(2);
}

/** A forma: exatamente crédito, débito ou Pix (o PDV sempre manda uma delas). Ausente ou outra → 400 (antes virava crédito calada). */
export function formaDaCobranca(f: unknown): FormaDaMaquininha {
  if (typeof f === 'string' && (FORMAS_DA_MAQUININHA as readonly string[]).includes(f)) return f as FormaDaMaquininha;
  throw recusa('Forma inválida: crédito, débito ou Pix.', 'TEF_FORMA_INVALIDA', { aceitas: [...FORMAS_DA_MAQUININHA] });
}

/** As parcelas: ausente = 1; senão inteiro de 1 a `PARCELAS_MAXIMAS_NO_CREDITO` no crédito e só 1 no débito e no Pix. */
export function parcelasDaCobranca(p: unknown, forma: FormaDaMaquininha): number {
  if (p == null) return 1;
  const maximo = forma === 'credito' ? PARCELAS_MAXIMAS_NO_CREDITO : 1;
  if (typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= maximo) return p;
  throw recusa(
    maximo === 1 ? 'Parcelas inválidas: a cobrança na maquininha é à vista (1 parcela).' : `Parcelas inválidas: de 1 a ${maximo} no crédito.`,
    'TEF_PARCELAS_INVALIDAS',
  );
}

/**
 * O corpo da criação (`POST /tef/pagamentos`). A ordem decide a resposta:
 *  1. o que só a aba do PDV antigo mandava: `comandaId` sem a chave da parcela, `usarAnterior`, `anterioresConferidas` → 409
 *     `TEF_TELA_ANTIGA` (a tela atualiza e recebe de novo);
 *  2. `comandaId` junto da chave da parcela → 409 `TEF_COMANDA_NA_CRIACAO` (FIN-R13-02): a linha nasceria com a chave da venda A e a
 *     comanda B — a venda se liga depois, pelo vínculo condicional;
 *  3. campo de fora → 400; valor, forma, parcelas e loja com a regra exata → 400.
 */
export function corpoDaCriacao(
  dto: unknown,
  telaAntiga: () => Error,
  temParcela: (chave: unknown) => boolean,
): { valor: string; forma: FormaDaMaquininha; parcelas: number; chave: unknown; unidadeId: string | null } {
  if (dto != null && typeof dto === 'object' && !Array.isArray(dto)) {
    const d = dto as Record<string, any>;
    if (d.comandaId != null && temParcela(d.chave))
      throw new ConflictException({
        message:
          'A cobrança na maquininha nasce só com a venda (a chave da parcela); a comanda se liga depois, quando a venda é registrada. Nada foi gravado.',
        code: 'TEF_COMANDA_NA_CRIACAO',
      });
    if (CAMPOS_DA_TELA_ANTIGA.some((k) => k in d)) throw telaAntiga();
  }
  const d = soOsCamposDaRota(dto, 'criar');
  const forma = formaDaCobranca(d.forma);
  const valor = valorDaCobranca(d.valor);
  const parcelas = parcelasDaCobranca(d.parcelas, forma);
  if (d.unidadeId != null && !ehUuid(d.unidadeId)) throw recusa('Loja inválida.', 'TEF_LOJA_INVALIDA');
  return { valor, forma, parcelas, chave: d.chave, unidadeId: (d.unidadeId as string | undefined) ?? null };
}

/** `soPendente` do cancelamento: ausente = manual; senão só booleano de verdade (o PDV manda `true`) — "true" em texto é 400. */
export function soPendenteDoCorpo(dto: unknown): boolean {
  const d = soOsCamposDaRota(dto, 'cancelar');
  if (d.soPendente === undefined) return false;
  if (typeof d.soPendente === 'boolean') return d.soPendente;
  throw recusa('"soPendente" tem de ser true ou false.', 'TEF_CAMPO_INVALIDO');
}

/** A situação do simulador: exatamente aprovado ou negado (antes, qualquer outra virava "aprovado"). */
export function statusDoSimulador(dto: unknown): 'aprovado' | 'negado' {
  const d = soOsCamposDaRota(dto, 'simular');
  if (d.status === 'aprovado' || d.status === 'negado') return d.status;
  throw recusa('Situação do simulador inválida: aprovado ou negado.', 'TEF_STATUS_INVALIDO');
}

/**
 * Um texto do resultado, TOLERANTE NA FORMA: o número vira texto (o provedor pode devolver o NSU ou a autorização em número), o longo é
 * cortado, o que não é texto nem número fica de fora (e o nome vai ao log — `ignorados`). Nunca recusa: o resultado é de uma
 * cobrança que JÁ aconteceu na maquininha.
 */
function textoDoResultado(v: unknown, campo: string, maximo: number, ignorados: string[]): string | null {
  if (v != null && typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) ignorados.push(campo);
  return textoNormalizado(v, maximo);
}

/** O tamanho máximo do NSU gravado (o resto é cortado — `resultadoDaMaquininha`). */
export const TAMANHO_DO_NSU = 64;

/**
 * A normalização de um texto do resultado: o número vira texto, aparado, cortado no máximo, vazio = nulo; o que não é texto nem número
 * = nulo. A MESMA nos dois lados da comparação (FIN-R14-02, V74): o reenvio do comprovante que a API ANTIGA gravou cru (espaços no fim,
 * 65 caracteres) é reconhecido como o mesmo — comparar o recebido normalizado com o gravado cru dava 400 e mandava a aprovação à
 * conciliação manual.
 *
 * E IDEMPOTENTE — normalizar o já normalizado dá o mesmo (FIN-R15-01): o corte vem DEPOIS de aparar, então pode deixar um espaço no
 * fim (o 64º caractere de um NSU longo) — ele é aparado de novo. Sem isso a API GRAVAVA "…63 caracteres + espaço", o reenvio do mesmo
 * comprovante normalizava o gravado para "…63 caracteres" e a comparação dava diferente: 400 e a aprovação ia à conciliação manual.
 */
export function textoNormalizado(v: unknown, maximo: number): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
  if (typeof v !== 'string') return null;
  const t = v.trim().slice(0, maximo).trimEnd();
  return t || null;
}

/**
 * O resultado da maquininha (`POST /tef/:id/resultado` e o simulador): EXATO NO SIGNIFICADO e TOLERANTE NA FORMA (rodada 13, ajuste do
 * coordenador — V74: o fluxo legítimo inclui o agente ANTIGO).
 *  • a situação é EXATA: só aprovado ou negado (V20 — antes qualquer outra virava "negado" calada e tirava a cobrança das aptas); o
 *    resto é 400;
 *  • o resto é tolerante, porque O AGENTE É COPIADO À MÃO no PC da loja (não vai no `.exe` nem no `.zip` — RELEASES.md) e TODA versão
 *    dele vale: a que está na loja manda o resultado CRU do provedor (`body: r`), com campos a mais e talvez o NSU em número. Recusar
 *    esse corpo recusava o registro de uma APROVAÇÃO REAL — a cobrança ficava "processando" e a loja parada em TEF_COBRANCA_EM_CURSO.
 *    Então: campo a mais é IGNORADO (não grava; só os NOMES vão ao log local — `ignorados`), NSU e autorização em número viram texto,
 *    texto longo é cortado, e o NSU NÃO é obrigatório na aprovação (aceitá-la sem NSU é melhor que perdê-la; o painel mostra sem NSU).
 */
export function resultadoDaMaquininha(dto: unknown): {
  status: 'aprovado' | 'negado';
  nsu: string | null;
  autorizacao: string | null;
  bandeira: string | null;
  mensagem: string | null;
  ignorados: string[];
} {
  if (dto == null || typeof dto !== 'object' || Array.isArray(dto))
    throw recusa('O resultado tem de ser um objeto com a situação (aprovado ou negado).', 'TEF_STATUS_INVALIDO');
  const d = dto as Record<string, any>;
  if (d.status !== 'aprovado' && d.status !== 'negado')
    throw recusa('Situação do resultado inválida: aprovado ou negado.', 'TEF_STATUS_INVALIDO');
  const aceitos: readonly string[] = CAMPOS_DA_PORTA.resultado;
  const ignorados = Object.keys(d).filter((k) => !aceitos.includes(k));
  return {
    status: d.status,
    nsu: textoDoResultado(d.nsu, 'nsu', TAMANHO_DO_NSU, ignorados),
    autorizacao: textoDoResultado(d.autorizacao, 'autorizacao', 64, ignorados),
    bandeira: textoDoResultado(d.bandeira, 'bandeira', 64, ignorados),
    mensagem: textoDoResultado(d.mensagem, 'mensagem', 1000, ignorados),
    ignorados,
  };
}

/** O lote que o agente TEF grava no disco antes de pedir as pendentes (FIN-R3-02) — o `randomUUID()` dele cabe aqui. */
export const loteDoAgente = (lote: unknown): lote is string => typeof lote === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(lote);

/**
 * O lote da leitura do agente: AUSENTE = o agente antigo (sem lote); presente, só o formato que o agente gera — inclusive o VAZIO ou só
 * com espaços (`?lote=`), que é 400 (FIN-R14-04, rodada 14: o vazio caía no caminho do agente antigo, movia uma moderna para
 * "processando" sem lote e a repetição com o mesmo lote voltava vazia). Antes de qualquer gravação.
 */
export function loteDaLeitura(lote: unknown, consulta: unknown): string | null {
  soOsCamposDaRota(consulta, 'pendentes');
  if (lote === undefined) return null;
  if (loteDoAgente(lote)) return lote;
  throw recusa('Lote inválido (o parâmetro "lote" veio vazio ou fora do formato).', 'TEF_LOTE_INVALIDO');
}

/** Os ids da confirmação do lote: lista de uuids, até `IDS_MAXIMOS_NO_LOTE` (antes o inválido era tirado calado e a lista cortada). */
export function idsDaConfirmacao(dto: unknown): string[] {
  const d = soOsCamposDaRota(dto, 'recebido');
  if (!Array.isArray(d.ids)) throw recusa('Informe "ids" (a lista das cobranças recebidas).', 'TEF_CAMPO_INVALIDO');
  if (d.ids.length > IDS_MAXIMOS_NO_LOTE) throw recusa(`Mais de ${IDS_MAXIMOS_NO_LOTE} cobranças num lote.`, 'TEF_CAMPO_INVALIDO');
  if (!d.ids.every(ehUuid)) throw recusa('Cobrança inválida na lista.', 'TEF_ID_INVALIDO');
  return d.ids as string[];
}

/**
 * O corpo da configuração (`PUT /tef/config`): `ativo` obrigatório (booleano — V15) e `unidadeId` opcional (a loja viva desta empresa é
 * conferida no serviço). Provedor e terminal são configuração da DISTRIBUIÇÃO (FIN-R2-30): a loja não os manda — 400 com o motivo.
 */
export function corpoDaConfig(dto: unknown, exigirBooleano: (v: unknown, campo: string) => boolean): { ativo: boolean; unidadeId: string | null } {
  if (dto != null && typeof dto === 'object' && !Array.isArray(dto)) {
    const daDistribuicao = ['provedor', 'terminalId'].filter((k) => k in (dto as any));
    if (daDistribuicao.length)
      throw recusa(
        `O provedor e o terminal da maquininha são configurados pela distribuição Regem, não pela loja (${daDistribuicao.join(', ')}). Nada foi gravado.`,
        'TEF_CONFIG_DA_DISTRIBUICAO',
      );
  }
  const d = soOsCamposDaRota(dto, 'config');
  const ativo = exigirBooleano(d.ativo, 'TEF ativo');
  if (d.unidadeId != null && !ehUuid(d.unidadeId)) throw recusa('Loja inválida.', 'TEF_LOJA_INVALIDA');
  return { ativo, unidadeId: (d.unidadeId as string | undefined) ?? null };
}
