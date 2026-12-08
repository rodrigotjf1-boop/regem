import { BadRequestException } from '@nestjs/common';
import { ORDEM_DO_RELATORIO, SITUACOES_DO_RELATORIO, type GrupoDoRelatorio, type SituacaoDoRelatorio } from './relatorio-pedidos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PORTA DAS ROTAS DO ACERTO E DOS PEDIDOS DO DIA (frente 2 — `mockups/regem-acerto-entregador.html`, AE-8 a AE-15). Só os campos
// que a tela manda DE FATO, cada um com o valor exato; qualquer outro, ou um valor fora da regra, recusa com o motivo ANTES de
// gravar (V158). Nada é "consertado" calado (`?? padrão`, `Number(x) || 1`): o que a tela não mandou fica de fora; o que mandou
// errado volta 400.
//
// | Rota                                      | Campo          | Quem manda                    | Regra                                       |
// |-------------------------------------------|----------------|-------------------------------|---------------------------------------------|
// | GET despacho/a-receber                    | pedidos        | o "Quem leva?" do Painel      | 1 a 50 uuids separados por vírgula          |
// | POST despachar-varios                     | pedidos[]      | Painel (despachar vários)     | 1 a 50, { id: uuid, de: confirmado|pronto } |
// |                                           | entregadorId   | o "Quem leva?"                | uuid ou null ("sem entregador (de fora)")   |
// | POST pedidos/:id/trocar-entregador        | entregadorId   | "É do Carlos" / a troca       | uuid                                        |
// |                                           | de             | o entregador que a tela viu   | uuid ou null                                |
// | POST acerto/receber                       | entregadorId   | a gaveta do acerto            | uuid                                        |
// |                                           | comandas[]     | as marcadas                   | 1 a 100, { pedidoId, versao, codigo }       |
// |                                           | senha          | a do gerente (sem o código)   | texto até 200, ou ausente/null              |
// | POST acerto/imprimir                      | lote           | "Imprimir o acerto"           | uuid                                        |
// | GET relatorio/pedidos                     | consulta       | Relatórios › Pedidos          | periodo, dia, turnoId, forma, entregador,   |
// |                                           |                |                               | busca, situacao, limite                     |
// | POST relatorio/pedidos/imprimir           | corpo          | "Imprimir a lista"            | os mesmos da consulta, sem o limite         |

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ehUuid = (x: unknown): x is string => typeof x === 'string' && UUID.test(x);

/** O corpo é um objeto (nunca lista, texto ou número) e só traz os campos aceitos. */
function objetoComOs(dto: unknown, aceitos: readonly string[], onde = 'O corpo da requisição'): Record<string, unknown> {
  if (dto == null) return {};
  if (typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException(`${onde} tem de ser um objeto.`);
  const fora = Object.keys(dto as object).filter((k) => !aceitos.includes(k));
  if (fora.length) throw new BadRequestException(`Campo não aceito nesta rota: ${fora.join(', ')}. Nada foi gravado.`);
  return dto as Record<string, unknown>;
}

function uuidObrigatorio(v: unknown, oQue: string): string {
  if (!ehUuid(v)) throw new BadRequestException(`${oQue} inválido.`);
  return v.toLowerCase();
}

function uuidOuNulo(v: unknown, oQue: string): string | null {
  if (v === null || v === undefined) return null;
  return uuidObrigatorio(v, oQue);
}

// ── Despachar vários e trocar o entregador (AE-8, AE-9) ────────────────────────────────────────────────────────────────────

export const MAX_PEDIDOS_NO_DESPACHO = 50;
/** As etapas de onde o pedido sai para a entrega (`DeliveryService.despachar`). */
const ETAPAS_QUE_DESPACHAM = ['confirmado', 'pronto'] as const;

export function corpoDoDespachoDeVarios(dto: unknown): { pedidos: { id: string; de: string }[]; entregadorId: string | null } {
  const c = objetoComOs(dto, ['pedidos', 'entregadorId']);
  if (!Array.isArray(c.pedidos) || !c.pedidos.length) throw new BadRequestException('Escolha os pedidos a despachar.');
  if (c.pedidos.length > MAX_PEDIDOS_NO_DESPACHO) throw new BadRequestException(`Despache até ${MAX_PEDIDOS_NO_DESPACHO} pedidos de uma vez.`);
  if (!('entregadorId' in c)) throw new BadRequestException('Escolha quem leva (ou "sem entregador").');
  const pedidos = c.pedidos.map((p: unknown) => {
    const x = objetoComOs(p, ['id', 'de'], 'Cada pedido');
    if (typeof x.de !== 'string' || !(ETAPAS_QUE_DESPACHAM as readonly string[]).includes(x.de))
      throw new BadRequestException('A etapa do pedido que a tela viu é inválida.');
    return { id: uuidObrigatorio(x.id, 'Pedido'), de: x.de };
  });
  if (new Set(pedidos.map((p) => p.id)).size !== pedidos.length) throw new BadRequestException('O mesmo pedido veio duas vezes.');
  return { pedidos, entregadorId: uuidOuNulo(c.entregadorId, 'Entregador') };
}

/** O "Quem leva?" do Painel lê o a receber dos pedidos que vai despachar: `?pedidos=<uuid>,<uuid>` (1 a 50, sem repetir). */
export function consultaDoAReceber(q: unknown): { pedidos: string[] } {
  const c = objetoComOs(q, ['pedidos'], 'A consulta');
  if (typeof c.pedidos !== 'string' || !c.pedidos.trim()) throw new BadRequestException('Escolha os pedidos.');
  const partes = c.pedidos.split(',').map((x) => x.trim());
  if (partes.length > MAX_PEDIDOS_NO_DESPACHO) throw new BadRequestException(`Até ${MAX_PEDIDOS_NO_DESPACHO} pedidos de uma vez.`);
  const pedidos = partes.map((x) => uuidObrigatorio(x, 'Pedido'));
  if (new Set(pedidos).size !== pedidos.length) throw new BadRequestException('O mesmo pedido veio duas vezes.');
  return { pedidos };
}

export function corpoDaTrocaDeEntregador(dto: unknown): { entregadorId: string; de: string | null } {
  const c = objetoComOs(dto, ['entregadorId', 'de']);
  if (!('de' in c)) throw new BadRequestException('Falta o entregador que a tela mostrou.');
  return { entregadorId: uuidObrigatorio(c.entregadorId, 'Entregador'), de: uuidOuNulo(c.de, 'Entregador de antes') };
}

// ── O acerto (AE-4 a AE-7, AE-12) ──────────────────────────────────────────────────────────────────────────────────────────

export const MAX_COMANDAS_NA_PORTA = 100;

export function corpoDoRecebimento(dto: unknown): {
  entregadorId: string;
  comandas: { pedidoId: string; versao: string; codigo: string | null }[];
  senha: string | null;
} {
  const c = objetoComOs(dto, ['entregadorId', 'comandas', 'senha']);
  const entregadorId = uuidObrigatorio(c.entregadorId, 'Entregador');
  if (!Array.isArray(c.comandas) || !c.comandas.length) throw new BadRequestException('Marque as comandas que ele trouxe.');
  if (c.comandas.length > MAX_COMANDAS_NA_PORTA) throw new BadRequestException(`Receba até ${MAX_COMANDAS_NA_PORTA} comandas de uma vez.`);
  const comandas = c.comandas.map((v: unknown) => {
    const x = objetoComOs(v, ['pedidoId', 'versao', 'codigo'], 'Cada comanda');
    if (typeof x.versao !== 'string' || !x.versao || x.versao.length > 500)
      throw new BadRequestException('A comanda veio sem a versão que a tela mostrou. Atualize a tela.');
    let codigo: string | null = null;
    if (x.codigo !== null && x.codigo !== undefined) {
      if (typeof x.codigo !== 'string') throw new BadRequestException('O código do cliente é inválido.');
      const limpo = x.codigo.replace(/\s/g, '');
      if (limpo.length > 20 || !/^[0-9A-Za-z]*$/.test(limpo)) throw new BadRequestException('O código do cliente é inválido.');
      codigo = limpo || null;
    }
    return { pedidoId: uuidObrigatorio(x.pedidoId, 'Pedido'), versao: x.versao, codigo };
  });
  if (new Set(comandas.map((x) => x.pedidoId)).size !== comandas.length) throw new BadRequestException('A mesma comanda veio duas vezes.');
  let senha: string | null = null;
  if (c.senha !== null && c.senha !== undefined) {
    if (typeof c.senha !== 'string' || c.senha.length > 200) throw new BadRequestException('Senha inválida.');
    senha = c.senha;
  }
  return { entregadorId, comandas, senha };
}

export function corpoDaImpressaoDoAcerto(dto: unknown): { lote: string } {
  const c = objetoComOs(dto, ['lote']);
  return { lote: uuidObrigatorio(c.lote, 'Acerto') };
}

// ── Os pedidos do dia e do turno (AE-15) ───────────────────────────────────────────────────────────────────────────────────

/** A página da lista (o plano A1 do protótipo: "a página de 50"); "Mostrar mais" pede até o máximo. */
export const LIMITE_PADRAO_DA_LISTA = 50;
export const LIMITE_MAXIMO_DA_LISTA = 500;
const PERIODOS = ['hoje', 'dia', 'turno'] as const;

export interface ConsultaDaPorta {
  periodo: 'hoje' | 'dia' | 'turno';
  dia: string | null;
  turnoId: string | null;
  forma: GrupoDoRelatorio | null;
  entregador: string | null;
  busca: string | null;
  situacao: SituacaoDoRelatorio | null;
  limite: number;
}

/** Um dia do calendário de verdade, no formato do seletor nativo (AAAA-MM-DD). */
function diaValido(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Um campo de texto da consulta: ausente ou vazio = não veio; repetido na URL (vira lista) ou de outro tipo = a recusa dada. */
function textoDa(v: unknown, recusa: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') throw new BadRequestException(recusa);
  return v;
}

function consultaDe(c: Record<string, unknown>, comLimite: boolean): ConsultaDaPorta {
  const periodoTxt = textoDa(c.periodo, 'Período inválido: hoje, dia ou turno.') ?? 'hoje';
  if (!(PERIODOS as readonly string[]).includes(periodoTxt)) throw new BadRequestException('Período inválido: hoje, dia ou turno.');
  const periodo = periodoTxt as ConsultaDaPorta['periodo'];

  const dia = textoDa(c.dia, 'Dia inválido.');
  if (dia !== null && !diaValido(dia)) throw new BadRequestException('Dia inválido.');
  if (periodo === 'dia' && !dia) throw new BadRequestException('Escolha o dia.');
  if (periodo !== 'dia' && dia) throw new BadRequestException('O dia só vale com o período "outro dia".');

  const turnoTxt = textoDa(c.turnoId, 'Turno inválido.');
  if (turnoTxt !== null && periodo !== 'turno') throw new BadRequestException('O turno só vale com o período "turno".');
  const turnoId = turnoTxt === null ? null : uuidObrigatorio(turnoTxt, 'Turno');

  const formaTxt = textoDa(c.forma, 'Forma de pagamento inválida.');
  if (formaTxt !== null && !(ORDEM_DO_RELATORIO as string[]).includes(formaTxt)) throw new BadRequestException('Forma de pagamento inválida.');

  const entregadorTxt = textoDa(c.entregador, 'Entregador inválido.');
  if (entregadorTxt !== null && entregadorTxt !== 'sem' && entregadorTxt !== 'canal' && !ehUuid(entregadorTxt))
    throw new BadRequestException('Entregador inválido.');

  const buscaTxt = textoDa(c.busca, 'Busca inválida.');
  const busca = buscaTxt === null ? null : buscaTxt.trim();
  if (busca !== null && busca.length > 80) throw new BadRequestException('A busca tem até 80 letras.');

  const situacaoTxt = textoDa(c.situacao, 'Situação inválida.');
  if (situacaoTxt !== null && !(SITUACOES_DO_RELATORIO as string[]).includes(situacaoTxt)) throw new BadRequestException('Situação inválida.');

  let limite = LIMITE_PADRAO_DA_LISTA;
  if (comLimite) {
    const l = textoDa(typeof c.limite === 'number' ? String(c.limite) : c.limite, `O limite vai de 1 a ${LIMITE_MAXIMO_DA_LISTA}.`);
    if (l !== null) {
      if (!/^\d{1,4}$/.test(l) || Number(l) < 1 || Number(l) > LIMITE_MAXIMO_DA_LISTA)
        throw new BadRequestException(`O limite vai de 1 a ${LIMITE_MAXIMO_DA_LISTA}.`);
      limite = Number(l);
    }
  }

  return {
    periodo,
    dia,
    turnoId,
    forma: formaTxt as GrupoDoRelatorio | null,
    entregador: entregadorTxt === null ? null : ehUuid(entregadorTxt) ? entregadorTxt.toLowerCase() : entregadorTxt,
    busca: busca || null,
    situacao: situacaoTxt as SituacaoDoRelatorio | null,
    limite,
  };
}

const CAMPOS_DA_CONSULTA = ['periodo', 'dia', 'turnoId', 'forma', 'entregador', 'busca', 'situacao'] as const;

/** A consulta da lista (GET): os filtros e a página. */
export function consultaDoRelatorio(q: unknown): ConsultaDaPorta {
  return consultaDe(objetoComOs(q, [...CAMPOS_DA_CONSULTA, 'limite'], 'A consulta'), true);
}

/** "Imprimir a lista" (POST): os mesmos filtros, sem a página — sai o filtro inteiro. */
export function corpoDaImpressaoDaLista(dto: unknown): ConsultaDaPorta {
  return consultaDe(objetoComOs(dto, CAMPOS_DA_CONSULTA), false);
}
