import { sql } from 'drizzle-orm';
import { CANAIS_INTEGRADOS_DO_GRUPO, CANAIS_MARKETPLACE_DO_GRUPO } from '../../common/grupo-do-canal';
import { precosNa99Ligado } from '../../common/precos-na-99';
import { servidoresAtrasados } from '../../common/servidores-da-empresa';
import { rotuloDoCanal } from '../../common/via-do-pedido';
import { enviosDa99 } from '../integracoes/food99/food99-envios';
import { enviosDoAlvo } from '../orzuni/envios-do-alvo';
import type { PublicacaoNoTotem } from '../publicar-integracoes/publicar-integracoes.regras';
import type { PublicarIntegracoesService } from '../publicar-integracoes/publicar-integracoes.service';
import { linhas, listaPg, type Executor } from './alimentos.comum';
import { junta } from './equipe-contas';

// O PRATO EM CADA CANAL (SA-13). O balcão, o cardápio digital, a mesa, o robô do WhatsApp e o totem obedecem à trava do Regem. No iFood e na
// 99 o Regem pausa sozinho onde a loja está ligada para isso; onde não está, a tela manda a pessoa pausar lá, e não diz que saiu.

/**
 * A primeira versão do servidor da loja que obedece à trava. ⚠️ O corte da 1.30.24 (26/12/2026) saiu sem ela: se a 1.30.25 também sair,
 * este número sobe junto (o `RELEASES.md` registra a dependência).
 */
export const VERSAO_DA_LOJA_QUE_OBEDECE = '1.30.25';

/** `sai`: vai sair (antes) ou já saiu (depois) · `caminho`: o Regem mandou e espera a resposta · `falta`: alguém tem de fazer lá. */
export type SituacaoDoCanal = 'sai' | 'caminho' | 'falta';
export interface CanalDoPrato {
  canal: 'balcao' | 'cardapio' | 'ifood' | '99food' | 'totem' | 'tv' | 'outro';
  nome: string;
  situacao: SituacaoDoCanal;
  frase: string;
}

/** Quem pausa no aplicativo: o Regem; só a pessoa, lá; não deu para saber agora; ou a loja não o usa (nulo). */
export type QuemPausa = 'regem' | 'la' | 'nao_sei' | null;
/** O que as lojas têm ligado. Com mais de uma, vale a que pede alguém: se numa delas a pausa é à mão, a tela manda ver. */
export interface CanaisLigados {
  /** As versões dos servidores destas lojas que ainda não obedecem à trava. */
  servidoresVelhos: string[];
  ifood: QuemPausa;
  noventaENove: QuemPausa;
  outros: string[];
  /** Nulo: não deu para ler. */
  totem: boolean | null;
  tv: boolean | null;
  /** Onde avisar o totem. Nula: a empresa sem loja cadastrada. */
  lojasComTotem: (string | null)[];
}

export type LeCanais = Pick<PublicarIntegracoesService, 'filaDoIfood' | 'totemLigado' | 'tvLigada'>;

/** Estas lojas (nenhuma: a empresa sem loja cadastrada). Lê o banco e as ligações, e não chama aplicativo nenhum. */
export async function lerCanaisLigados(ex: Executor, publicar: LeCanais, tenantId: string, lojas: readonly string[]): Promise<CanaisLigados> {
  const onde: (string | null)[] = lojas.length ? [...lojas] : [null];
  const so = onde.length === 1 ? onde[0] : null;
  const usam = linhas(
    await ex.execute(sql`
      select distinct lower(canal) as canal, unidade_id::text as loja from integracao
       where tenant_id = ${tenantId}::uuid and ativo and lower(canal) = any(${listaPg([...CANAIS_MARKETPLACE_DO_GRUPO, ...CANAIS_INTEGRADOS_DO_GRUPO])}::text[])
       order by 1`),
  ).filter((x) => !x.loja || !lojas.length || lojas.includes(String(x.loja)));
  const usa = (canal: string, loja: string | null): boolean => usam.some((x) => x.canal === canal && (!x.loja || !loja || x.loja === loja));
  const velhos = await servidoresAtrasados(ex, tenantId, VERSAO_DA_LOJA_QUE_OBEDECE, so);
  const pausaNa99 = usa('99food', so) && (await precosNa99Ligado(ex, tenantId));
  const noIfood: QuemPausa[] = [];
  const totens: { loja: string | null; tem: boolean | null }[] = [];
  for (const loja of onde) {
    const daqui = await publicar.filaDoIfood(tenantId, loja).then((f) => f !== null, () => null);
    noIfood.push(daqui === null ? 'nao_sei' : daqui ? 'regem' : usa('ifood', loja) ? 'la' : null);
    totens.push({ loja, tem: await publicar.totemLigado(tenantId, loja) });
  }
  return {
    servidoresVelhos: velhos.map((s) => (s.versao ? `versão ${s.versao}` : 'sem versão informada')),
    ifood: (['la', 'nao_sei', 'regem'] as const).find((q) => noIfood.includes(q)) ?? null,
    noventaENove: pausaNa99 ? 'regem' : usa('99food', so) ? 'la' : null,
    outros: [...new Set(usam.map((x) => String(x.canal)))].filter((c) => c !== 'ifood' && c !== '99food'),
    totem: totens.some((t) => t.tem) ? true : totens.some((t) => t.tem === null) ? null : false,
    tv: await publicar.tvLigada(tenantId, so).catch(() => null),
    lojasComTotem: totens.filter((t) => t.tem).map((t) => t.loja),
  };
}

/** O que a fila do canal respondeu da pausa deste prato. */
export interface EnvioDaPausa {
  situacao: string;
  frase: string | null;
}
const RECUSADOS = ['nao_encontrado', 'recusado', 'parcial', 'desistiu', 'nao_enviado'];
const ESPERANDO = ['na_fila', 'enviando'];
/** De várias lojas, a que pede alguém; depois, a que ainda espera. */
const aPior = (envios: readonly EnvioDaPausa[]): EnvioDaPausa | null =>
  envios.find((e) => RECUSADOS.includes(e.situacao)) ?? envios.find((e) => ESPERANDO.includes(e.situacao)) ?? envios[0] ?? null;

/** O último envio da pausa do prato ao iFood e à 99, nestas lojas (nenhuma = todas). */
export async function lerEnviosDaPausa(ex: Executor, tenantId: string, lojas: readonly string[], produtoId: string, ligados: CanaisLigados) {
  const destas = (loja: string | null | undefined): boolean => !lojas.length || !loja || lojas.includes(loja);
  let ifood: EnvioDaPausa | null = null;
  let noventaENove: EnvioDaPausa | null = null;
  if (ligados.ifood === 'regem') ifood = aPior((await enviosDoAlvo(ex, tenantId, 'produto', produtoId)).filter((e) => e.oQue === 'pausa' && destas(e.unidadeId)));
  if (ligados.noventaENove === 'regem') {
    // Na 99 o envio é da ligação, e a loja sai dela.
    const lojaDe = new Map(
      linhas(await ex.execute(sql`select id::text as id, unidade_id::text as loja from integracao where tenant_id = ${tenantId}::uuid and lower(canal) = '99food'`)).map(
        (x) => [String(x.id), (x.loja ?? null) as string | null] as const,
      ),
    );
    noventaENove = aPior((await enviosDa99(ex, tenantId, produtoId)).filter((e) => e.oQue === 'pausa' && destas(lojaDe.get(e.unidadeId))));
  }
  return { ifood, noventaENove };
}

export interface OQueSeSabe {
  ligados: CanaisLigados;
  /** O que o cadastro diz do prato: só vai ao aplicativo o que está marcado lá e tem código. */
  prato: { noIfood: boolean; na99: boolean; temCodigo: boolean };
  /** O prato já está fora de venda. */
  saiu: boolean;
  envios?: { ifood: EnvioDaPausa | null; noventaENove: EnvioDaPausa | null };
  /** O que o totem respondeu, quando o Regem acabou de avisar. */
  totem?: PublicacaoNoTotem | null;
}

const APPS = {
  ifood: { nome: 'iFood', o: 'O iFood', no: 'no iFood', app: 'no app do iFood' },
  '99food': { nome: '99', o: 'A 99', no: 'na 99', app: 'no app da 99' },
} as const;
const comPonto = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);

function noApp(canal: keyof typeof APPS, quem: Exclude<QuemPausa, null>, estaLa: boolean, temCodigo: boolean, saiu: boolean, envio: EnvioDaPausa | null): CanalDoPrato {
  const { nome, o, no, app } = APPS[canal];
  const linha = (situacao: SituacaoDoCanal, frase: string): CanalDoPrato => ({ canal, nome, situacao, frase });
  if (quem === 'la') return linha('falta', `O Regem não pausa ${no} nesta loja. Se o prato estiver lá, pause ${app}.`);
  if (quem === 'nao_sei') return linha('falta', `Não consegui conferir a ligação ${canal === 'ifood' ? 'do iFood' : 'da 99'} agora. Se o prato estiver lá, pause ${app}.`);
  if (!estaLa) return linha('sai', `Pelo cadastro, este prato não está ${no}.`);
  if (!temCodigo) return linha('falta', `Sem o código PDV, o Regem não acha o prato ${no}. Pause ${app}.`);
  if (!saiu) return linha('sai', 'O Regem pausa lá sozinho.');
  if (!envio || ESPERANDO.includes(envio.situacao)) return linha('caminho', envio?.frase ? `${comPonto(envio.frase)} Com pressa, pause ${app}.` : `Mandei pausar. ${o} ainda não respondeu.`);
  if (envio.situacao === 'nao_encontrado') return linha('falta', `Não achei este prato ${no} pelo código. Pause ${app}.`);
  if (RECUSADOS.includes(envio.situacao)) return linha('falta', `${envio.frase ? `${comPonto(envio.frase)} ` : ''}Pause ${app}.`);
  return linha('sai', `Pausado ${no}.`);
}

/** Uma linha por canal, na ordem da tela. Só entra o que a loja usa. */
export function canaisDoPrato({ ligados, prato, saiu, envios, totem }: OQueSeSabe): CanalDoPrato[] {
  const pronto = saiu ? 'Fora de venda.' : 'Sai na hora.';
  const velhos = [...new Set(ligados.servidoresVelhos)];
  const lista: CanalDoPrato[] = [
    velhos.length
      ? {
          canal: 'balcao', nome: 'Balcão e mesas', situacao: 'falta',
          frase: `O servidor da loja (${junta(velhos)}) só obedece a partir da versão ${VERSAO_DA_LOJA_QUE_OBEDECE}. Até atualizar, avise quem está no balcão.`,
        }
      : { canal: 'balcao', nome: 'Balcão e mesas', situacao: 'sai', frase: pronto },
    { canal: 'cardapio', nome: 'Cardápio digital e robô do WhatsApp', situacao: 'sai', frase: pronto },
  ];
  if (ligados.ifood) lista.push(noApp('ifood', ligados.ifood, prato.noIfood, prato.temCodigo, saiu, envios?.ifood ?? null));
  if (ligados.noventaENove) lista.push(noApp('99food', ligados.noventaENove, prato.na99, prato.temCodigo, saiu, envios?.noventaENove ?? null));
  for (const c of ligados.outros)
    lista.push({ canal: 'outro', nome: rotuloDoCanal(c), situacao: 'falta', frase: `O Regem não pausa lá. Se o prato estiver em ${rotuloDoCanal(c)}, pause também.` });
  if (ligados.totem === null) lista.push({ canal: 'totem', nome: 'Totem', situacao: 'caminho', frase: 'Não consegui conferir se a loja tem totem. Se tiver, sai em até 5 minutos.' });
  else if (ligados.totem)
    lista.push(
      !saiu
        ? { canal: 'totem', nome: 'Totem', situacao: 'sai', frase: 'O Regem avisa o totem na hora.' }
        : totem && !totem.publicado
          ? { canal: 'totem', nome: 'Totem', situacao: 'caminho', frase: 'O totem ainda não confirmou. Sai na próxima leitura, em até 5 minutos.' }
          : { canal: 'totem', nome: 'Totem', situacao: 'sai', frase: 'Fora de venda.' },
    );
  if (ligados.tv) lista.push({ canal: 'tv', nome: 'TV da loja', situacao: 'sai', frase: 'Aparece esgotado.' });
  return lista;
}

/** Os canais em que a pessoa pausou à mão, e em que só ela religa. */
export const religarLa = (canais: readonly CanalDoPrato[]): string[] => canais.filter((c) => c.situacao === 'falta' && c.canal !== 'balcao').map((c) => c.nome);

/** A frase da volta: o que voltou, o que voltou esgotado, o combo que ainda fica e o que se religa no aplicativo. */
export function fraseDaVolta(v: { nome: string; combos: readonly string[]; esgotados: readonly string[]; ficam: readonly { nome: string; por: string }[]; la: readonly string[] }): string {
  const partes = [`${v.nome} voltou à venda.`];
  if (v.combos.length) partes.push(`${v.combos.length === 1 ? 'Voltou' : 'Voltaram'} junto: ${junta([...v.combos])}.`);
  if (v.esgotados.length) partes.push(`${junta([...v.esgotados])}: falta insumo no estoque, e ${v.esgotados.length === 1 ? 'aparece esgotado' : 'aparecem esgotados'} até a entrada.`);
  for (const f of v.ficam) partes.push(`${f.nome} segue fora: leva ${f.por}.`);
  if (v.la.length) partes.push(`Se você pausou em ${junta([...v.la])}, religue por lá.`);
  return partes.join(' ');
}

/** A frase do resultado: nunca "saiu de tudo" enquanto falta um, ou enquanto um ainda não respondeu. */
export function fraseDaRetirada(canais: readonly CanalDoPrato[], pedidos: number): string {
  const nomes = (s: SituacaoDoCanal) => canais.filter((c) => c.situacao === s).map((c) => c.nome);
  const [faltam, aCaminho] = [nomes('falta'), nomes('caminho')];
  const partes = [
    faltam.length ? 'Fora de venda onde o Regem controla.' : aCaminho.length ? 'Fora de venda no que o Regem controla na hora.' : 'Fora de venda em todos os canais da loja.',
  ];
  if (faltam.length) partes.push(`Falta você ver: ${junta(faltam)}.`);
  if (aCaminho.length) partes.push(`Falta confirmar: ${junta(aCaminho)}.`);
  if (pedidos) partes.push(pedidos === 1 ? '1 pedido em aberto leva este prato.' : `${pedidos} pedidos em aberto levam este prato.`);
  return partes.join(' ');
}
