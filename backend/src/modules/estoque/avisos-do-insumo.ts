import { BadRequestException, ConflictException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { type MarcacaoDeAlergenos, marcacaoGravada } from '../../common/alergenos';
import { type Alcool, lerAlcool } from '../../common/avisos-do-prato';
import { oQueTrocou, type RetratoDoRotulo, retratoAoGravar, retratoGravado, trocaDoInsumo } from '../../common/rotulo-do-insumo';
import { colaborador, itemEstoque, itemFornecedor } from '../../db/schema';
import { nomeComCaraDeAlcool, nomeComCaraDeDestilado } from '../cardapio/cara-de-alcool';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS NO CADASTRO DO INSUMO (mig 628; fase S2 da "Segurança dos alimentos"): "contém álcool" e o retrato do rótulo conferido, gravados
// na MESMA transação do cadastro. A conta (quando o retrato nasce, se renova ou acusa a troca) é de `common/rotulo-do-insumo.ts`; aqui se
// lê como o insumo está, com a linha travada, e se diz o que gravar.
//
// O DESTILADO (mig 635) é a segunda pergunta de quem respondeu que contém álcool. O 'sim' liga a exigência da nota na entrada
// (`common/destilado.ts`) e guarda desde quando; sem o álcool, a resposta dele deixa de valer.

/** O que a tela mandou. Campo ausente = não mexe (V16). */
export interface AvisosQueVieram {
  marcacao?: MarcacaoDeAlergenos | null;
  alcool?: Alcool;
  destilado?: Alcool;
  marcas?: string[];
  /** A lista N:N, ou o campo antigo de um fornecedor só (que troca a lista inteira). */
  fornecedorIds?: string[];
  fornecedorId?: string | null;
  /**
   * O que a pessoa conferiu. 'tudo' = "conferi com o rótulo novo", do cadastro: as respostas gravadas valem para a embalagem de agora.
   * 'o_que_veio' = a tela dos avisos: vale só o que ela respondeu, e responder do álcool não confere os alérgenos.
   */
  conferiu?: 'tudo' | 'o_que_veio';
  /** As marcas que a tela mostrava quando a pessoa respondeu, se não são as que ficam gravadas. */
  vistas?: string[];
  /** O cadastro é de todas as lojas e foi salvo de dentro de uma: a marca e o fornecedor não mudam por aqui. */
  deTodasAsLojas?: boolean;
}

/** O que mudou, para a trilha de quem mexeu. */
export interface MudancaDosAvisos {
  alcool?: { de: Alcool; para: Alcool };
  destilado?: { de: Alcool; para: Alcool };
  rotulo?: 'conferido' | 'trocou_de_marca' | 'trocou_de_fornecedor' | 'sem_conferencia';
}

const unicos = (ids: (string | null | undefined)[]): string[] => [...new Set(ids.filter((x): x is string => !!x))];

/** A marca de álcool que veio: 'sim', 'nao', ou nulo para "ninguém disse". Outro valor é recusado (a porta já confere; o serviço também). */
export function alcoolDoDto(v: unknown): Alcool | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === 'sim' || v === 'nao') return v;
  throw new BadRequestException('Contém álcool: responda sim, não ou deixe sem resposta.');
}
/** A marca de destilado que veio, com os mesmos valores. */
export function destiladoDoDto(v: unknown): Alcool | undefined {
  if (v === undefined || v === null || v === 'sim' || v === 'nao') return v;
  throw new BadRequestException('Destilado: responda sim, não ou deixe sem resposta.');
}

/** Como a marca de destilado fica, e desde quando. Sem "contém álcool: sim" ela não existe; o que já era 'sim' conserva a data. */
function marcaDoDestilado(
  antes: { destilado: Alcool; desde: Date | null }, veio: Alcool | undefined, alcool: Alcool,
): { destilado: Alcool; destiladoEm: Date | null } {
  if (veio === 'sim' && alcool !== 'sim') throw new BadRequestException('Para marcar como destilado, responda antes que o produto contém álcool.');
  const destilado = alcool === 'sim' ? (veio === undefined ? antes.destilado : veio) : null;
  return { destilado, destiladoEm: destilado !== 'sim' ? null : antes.destilado === 'sim' ? antes.desde : new Date(Date.now()) };
}

async function nomeDaPessoa(tx: any, tenantId: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const [p] = await tx.select({ nome: colaborador.nome }).from(colaborador).where(and(eq(colaborador.id, id), eq(colaborador.tenantId, tenantId)));
  return p?.nome ?? null;
}

const semResposta = () => new BadRequestException('Marque o que o rótulo diz antes de dizer que conferiu.');
const cadastroDeTodasAsLojas = () =>
  new ConflictException({
    statusCode: 409,
    code: 'CADASTRO_DE_TODAS_AS_LOJAS',
    message:
      'Este cadastro é de todas as lojas: daqui, a marca e o fornecedor não mudam. Tire o que você acrescentou e salve de novo só com o que o rótulo diz.',
  });

const comOQueMudou = (
  alcool: { de: Alcool; para: Alcool }, destilado: { de: Alcool; para: Alcool }, rotulo: RetratoDoRotulo | null | undefined, em: string,
): MudancaDosAvisos | null => {
  const m: MudancaDosAvisos = {};
  if (alcool.de !== alcool.para) m.alcool = alcool;
  if (destilado.de !== destilado.para) m.destilado = destilado;
  if (rotulo === null) m.rotulo = 'sem_conferencia';
  else if (rotulo?.mudou?.em === em) m.rotulo = rotulo.mudou.oQue === 'marca' ? 'trocou_de_marca' : 'trocou_de_fornecedor';
  else if (rotulo?.em === em) m.rotulo = 'conferido';
  return Object.keys(m).length ? m : null;
};

/** O insumo que nasce: a marca de álcool e, se já veio conferido, o retrato do rótulo dele. */
export async function avisosDoInsumoNovo(
  tx: any,
  tenantId: string,
  veio: { marcacao: MarcacaoDeAlergenos | null; alcool: Alcool; destilado?: Alcool; marcas: string[]; fornecedores: (string | null | undefined)[] },
  autorId: string | null,
): Promise<{ alcool: Alcool; rotulo: RetratoDoRotulo | null; destilado: Alcool; destiladoEm: Date | null }> {
  const em = new Date(Date.now()).toISOString();
  const rotulo = retratoAoGravar({
    antes: { marcacao: null, alcool: null, retrato: null, marcas: [], fornecedores: [] },
    depois: { marcacao: veio.marcacao, alcool: veio.alcool, marcas: veio.marcas, fornecedores: unicos(veio.fornecedores) },
    conferiu: false,
    em,
    por: autorId,
    porNome: null,
  });
  return {
    alcool: veio.alcool,
    rotulo: rotulo ? { ...rotulo, porNome: await nomeDaPessoa(tx, tenantId, autorId) } : null,
    ...marcaDoDestilado({ destilado: null, desde: null }, veio.destilado, veio.alcool),
  };
}

/**
 * O insumo que muda: o que gravar nas colunas dos avisos, lido com a linha travada (dois salvamentos ao mesmo tempo ficam em fila, e o
 * segundo compara com o que o primeiro gravou). Vale para a troca de marca ou de fornecedor mesmo quando os avisos não vieram.
 */
export async function avisosDoInsumoMudado(
  tx: any,
  tenantId: string,
  itemId: string,
  veio: AvisosQueVieram,
  autorId: string | null,
): Promise<{ patch: { alcool?: Alcool; rotulo?: RetratoDoRotulo | null; destilado?: Alcool; destiladoEm?: Date | null }; mudou: MudancaDosAvisos | null }> {
  const mexe = [veio.marcacao, veio.alcool, veio.destilado, veio.marcas, veio.fornecedorIds, veio.fornecedorId].some((v) => v !== undefined) || veio.conferiu;
  if (!mexe) return { patch: {}, mudou: null };
  // Pelo que VEIO, e não por como o insumo ficaria: o pedido vazio não confere o que outra pessoa respondeu antes. Só o "sim" ou o "não"
  // do álcool já basta: a garrafa não traz lista de alérgenos.
  if (veio.conferiu === 'o_que_veio' && !veio.marcacao?.conferido && !veio.alcool) throw semResposta();
  const [atual] = await tx
    .select({
      alergenos: itemEstoque.alergenos, alcool: itemEstoque.alcool, rotulo: itemEstoque.rotulo, marcas: itemEstoque.marcas, fornecedorId: itemEstoque.fornecedorId,
      destilado: itemEstoque.destilado, destiladoEm: itemEstoque.destiladoEm,
    })
    .from(itemEstoque)
    .where(and(eq(itemEstoque.id, itemId), eq(itemEstoque.tenantId, tenantId), isNull(itemEstoque.deletedAt)))
    .for('no key update');
  if (!atual) return { patch: {}, mudou: null }; // quem grava responde "Item não encontrado"
  const ligados: { id: string }[] = await tx
    .select({ id: itemFornecedor.fornecedorId })
    .from(itemFornecedor)
    .where(and(eq(itemFornecedor.tenantId, tenantId), eq(itemFornecedor.itemId, itemId)));
  const antes = {
    marcacao: marcacaoGravada(atual.alergenos),
    alcool: lerAlcool(atual.alcool),
    retrato: retratoGravado(atual.rotulo),
    marcas: Array.isArray(atual.marcas) ? (atual.marcas as unknown[]).map(String) : [],
    fornecedores: unicos([atual.fornecedorId, ...ligados.map((l) => l.id)]),
  };
  const depois = {
    marcacao: veio.marcacao !== undefined ? veio.marcacao : antes.marcacao,
    alcool: veio.alcool !== undefined ? veio.alcool : antes.alcool,
    marcas: veio.marcas ?? antes.marcas,
    fornecedores: veio.fornecedorIds !== undefined ? unicos(veio.fornecedorIds) : veio.fornecedorId !== undefined ? unicos([veio.fornecedorId]) : antes.fornecedores,
  };
  if (veio.deTodasAsLojas) {
    if (oQueTrocou(antes, depois)) throw cadastroDeTodasAsLojas(); // a resposta é de uma embalagem que o cadastro não tem
    [depois.marcas, depois.fornecedores] = [antes.marcas, antes.fornecedores];
  }
  if (veio.conferiu === 'tudo' && !depois.marcacao?.conferido && !depois.alcool) throw semResposta();
  // Quem respondeu só do álcool não olhou os alérgenos: a conferência deles, se existe, continua sendo a que era.
  const conferiu = veio.conferiu === 'tudo' || (veio.conferiu === 'o_que_veio' && (!!veio.marcacao?.conferido || !depois.marcacao?.conferido));
  const em = new Date(Date.now()).toISOString();
  const rotulo = retratoAoGravar({ antes, depois, conferiu, vistas: veio.vistas, em, por: autorId, porNome: null });
  const conferidoAgora = rotulo?.em === em && !rotulo.mudou;
  if (rotulo && conferidoAgora) rotulo.porNome = await nomeDaPessoa(tx, tenantId, autorId);
  // O "não contém álcool" que está gravado era do rótulo antigo. Quem conferiu só os alérgenos do novo, aqui ou no cadastro, não respondeu
  // dele: volta a "ninguém disse", em vez de valer para uma embalagem que ninguém olhou. A troca pode ser a que já estava gravada ou a
  // marca que entrou neste mesmo salvar.
  const outroRotulo =
    trocaDoInsumo({ marcacao: antes.marcacao, alcool: antes.alcool, rotulo: atual.rotulo, marcas: atual.marcas, fornecedorId: atual.fornecedorId }) !== null ||
    oQueTrocou(antes.retrato ?? antes, depois) !== null;
  const tiraONao = conferidoAgora && outroRotulo && veio.conferiu !== 'tudo' && veio.alcool === undefined && depois.alcool === 'nao';
  if (tiraONao) depois.alcool = null;
  const eraDestilado = { destilado: lerAlcool(atual.destilado), desde: atual.destiladoEm ?? null };
  const marca = marcaDoDestilado(eraDestilado, veio.destilado, depois.alcool);
  return {
    patch: {
      ...(veio.alcool !== undefined || tiraONao ? { alcool: depois.alcool } : {}),
      ...(rotulo !== undefined ? { rotulo } : {}),
      ...(marca.destilado !== eraDestilado.destilado ? marca : {}),
    },
    mudou: comOQueMudou({ de: antes.alcool, para: depois.alcool }, { de: eraDestilado.destilado, para: marca.destilado }, rotulo, em),
  };
}

/**
 * O insumo de TODAS as lojas salvo de dentro de uma: do cadastro, a loja só grava o mínimo dela, e o que o rótulo diz vai junto, porque quem
 * está com a embalagem na mão é ela. Não veio resposta nenhuma? O insumo não é tocado.
 */
export async function gravarRotuloPelaLoja(tx: any, tenantId: string, itemId: string, veio: AvisosQueVieram, autorId: string | null): Promise<MudancaDosAvisos | null> {
  if (veio.marcacao === undefined && veio.alcool === undefined && veio.destilado === undefined && !veio.conferiu) return null;
  const { patch, mudou } = await avisosDoInsumoMudado(tx, tenantId, itemId, { ...veio, vistas: veio.marcas, deTodasAsLojas: true }, autorId);
  await tx
    .update(itemEstoque)
    .set({ ...(veio.marcacao !== undefined ? { alergenos: veio.marcacao } : {}), ...patch, updatedAt: new Date() })
    .where(and(eq(itemEstoque.id, itemId), eq(itemEstoque.tenantId, tenantId), isNull(itemEstoque.deletedAt)));
  return mudou;
}

/** O que a tela do insumo mostra dos avisos: quem conferiu o rótulo, a troca que pede outra conferência e a pergunta do álcool. */
export function avisosDaLinhaDoInsumo(r: {
  nome: unknown; alergenos: unknown; alcool: unknown; destilado?: unknown; rotulo: unknown; marcas: unknown; fornecedorId: unknown;
}) {
  const marcacao = marcacaoGravada(r.alergenos);
  const alcool = lerAlcool(r.alcool);
  const destilado = alcool === 'sim' ? lerAlcool(r.destilado) : null;
  const retrato = retratoGravado(r.rotulo);
  return {
    alcool,
    rotuloConferido: retrato ? { porNome: retrato.porNome, em: retrato.em } : null,
    trocaDoRotulo: trocaDoInsumo({ marcacao, alcool, rotulo: r.rotulo, marcas: r.marcas, fornecedorId: r.fornecedorId }),
    /** O nome lembra bebida alcoólica, e ninguém respondeu: a tela pergunta. Nunca é a marca. */
    pareceAlcool: alcool === null && nomeComCaraDeAlcool(r.nome),
    /** Destilado (mig 635): a resposta de uma pessoa, e a pergunta quando o nome lembra um e ninguém respondeu. */
    destilado,
    pareceDestilado: alcool === 'sim' && destilado === null && nomeComCaraDeDestilado(r.nome),
  };
}
