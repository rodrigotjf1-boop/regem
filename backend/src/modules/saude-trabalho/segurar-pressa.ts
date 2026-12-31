import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { IDEIA_SEM_PRESSA, LEI_DA_PRESSA, PORQUE_NAO_PODE, promessasDePressa, type PrometePressa } from '../../common/texto-que-promete-pressa';
import type { DrizzleDB } from '../../db/drizzle.module';
import { ONDE_FICA } from './frases-da-saude';
import type { OndeEsta } from './loja.leitura';
import { conflito, linhas, oErro, saudeESegurancaDisponivel, UUID } from './saude-trabalho.comum';

// O TEXTO QUE PROMETE PRESSA, segurado ANTES de ir ao ar (SST-13). A campanha, o cupom, o banner e a frase do cardápio perguntam aqui depois das
// recusas deles e antes da primeira gravação. Achou uma promessa: nada vai ao ar, o texto fica esperando em Pessoas › Saúde e segurança, e quem
// escreveu recebe o trecho, o porquê e uma ideia (409 `PROMETE_PRESSA`). Só o presidente libera, e o que ele liberou passa dali em diante.
//
// Nada sai do ar por aqui: a promessa que já está publicada naquele lugar passa, e a parte "Loja" avisa. Sem a peça ligada, no servidor da
// loja ou com o ajuste desligado, o banco nem é lido. Só funções: os módulos da campanha e do cardápio não importam o da saúde (ERR-321).

/** Onde o texto vai aparecer, e quem está pondo. */
export interface LugarDoTexto {
  tenantId: string;
  /** Nula: a empresa inteira. */
  unidadeId: string | null;
  onde: OndeEsta;
  quemId: string | null;
  /** O que o cliente já lê nesse lugar. Só é perguntado quando há uma promessa. */
  noAr?: () => Promise<ReadonlyArray<string | null | undefined>>;
}
export interface TextoQueVaiAoAr {
  /** A campanha, o cupom ou a linha do cardápio. Nulo: ainda não existe. */
  deId: string | null;
  /** Como a tela o chama: "Cupom VOLTA10". */
  nome: string;
  textos: ReadonlyArray<string | null | undefined>;
}

const log = new Logger('SegurarPressa');
/** O que cabe na linha: a frase comprida demais é cortada do mesmo jeito em toda conta. */
const oTrecho = (p: PrometePressa): string => p.trecho.slice(0, 400);
const curto = (t: string): string => (t.length > 70 ? `${t.slice(0, 69).trimEnd()}…` : t);

/**
 * Segura o que promete pressa, ou devolve o que fazer DEPOIS de publicar: o que esperava uma decisão naquele lugar foi trocado. Chame antes da
 * primeira gravação e fora da transação dela, porque o texto segurado fica gravado mesmo com a recusa.
 */
export async function segurarPressa(db: DrizzleDB, lugar: LugarDoTexto, vao: readonly TextoQueVaiAoAr[]): Promise<() => Promise<void>> {
  if (!saudeESegurancaDisponivel()) return async () => {};
  const { tenantId, onde } = lugar;
  const promessas = vao.flatMap((v) => v.textos.flatMap((texto) => promessasDePressa(texto).map((p) => ({ ...v, texto: texto!, motivo: p.motivo, trecho: oTrecho(p) }))));
  if (promessas.length && (await segura(db, tenantId))) {
    const noAr = new Set(((await lugar.noAr?.()) ?? []).flatMap((t) => promessasDePressa(t).map(oTrecho)));
    const liberadas = new Set(
      linhas(
        await db.execute(sql`
          select trecho from sst_texto where tenant_id = ${tenantId}::uuid and onde = ${onde} and decisao = 'publicou' and trecho in (${sql.join(promessas.map((p) => sql`${p.trecho}`), sql`, `)})`),
      ).map((l) => l.trecho as string),
    );
    const presas = promessas.filter((p) => !noAr.has(p.trecho) && !liberadas.has(p.trecho));
    if (presas.length) throw await recusar(db, lugar, presas);
  }
  return () => foiTrocado(db, lugar, vao);
}

/** O ajuste nasce ligado: só a empresa que o desligou publica sem esperar. */
async function segura(db: DrizzleDB, tenantId: string): Promise<boolean> {
  const [a] = linhas(await db.execute(sql`select segurar_pressa from sst_ajuste where tenant_id = ${tenantId}::uuid`));
  return a?.segurar_pressa !== false;
}

type Presa = TextoQueVaiAoAr & { texto: string; motivo: PrometePressa['motivo']; trecho: string };

async function recusar(db: DrizzleDB, { tenantId, unidadeId, onde, quemId }: LugarDoTexto, presas: readonly Presa[]) {
  const t = sql`${tenantId}::uuid`;
  const quem = quemId && UUID.test(quemId) ? quemId : null;
  // A loja vem do corpo do pedido: só vale a que for desta empresa (V130). Sem loja, a decisão se toma na primeira da lista.
  const lojas = linhas(await db.execute(sql`select id::text as id from unidade where tenant_id = ${t} and deleted_at is null order by nome, id`)).map((l) => l.id as string);
  const loja = lojas.find((id) => id === unidadeId?.toLowerCase()) ?? null;
  const textos: Array<{ id: string; nome: string; trecho: string; porque: string }> = [];
  for (const p of presas) {
    // Segurado antes e ainda esperando: é o mesmo, e não entra outro.
    await db.execute(sql`
      insert into sst_texto (tenant_id, unidade_id, onde, de_id, nome, texto, trecho, que, anotado_por, anotado_por_nome)
      values (${t}, ${loja}::uuid, ${onde}, ${p.deId}::uuid, ${p.nome.slice(0, 120)}, ${p.texto.slice(0, 4000)}, ${p.trecho}, ${p.motivo}, ${quem}::uuid,
              (select c.nome from colaborador c where c.id = ${quem}::uuid and c.tenant_id = ${t}))
      on conflict do nothing`);
    const [gravado] = linhas(
      await db.execute(sql`
        select id::text as id, nome from sst_texto
         where tenant_id = ${t} and onde = ${onde} and de_id is not distinct from ${p.deId}::uuid and trecho = ${p.trecho} and decidido_em is null`),
    );
    if (gravado && !textos.some((x) => x.id === gravado.id)) textos.push({ id: gravado.id, nome: gravado.nome, trecho: p.trecho, porque: PORQUE_NAO_PODE[p.motivo] });
  }
  return conflito(
    `Não foi ao ar: "${curto(presas[0].trecho)}" promete pressa na entrega. Troque o texto, ou o presidente libera em ${ONDE_FICA.equipe.texto}.`,
    'PROMETE_PRESSA',
    { textos, ideia: IDEIA_SEM_PRESSA, lei: LEI_DA_PRESSA, loja: loja ?? lojas[0] ?? null },
  );
}

/** Os textos do modelo da campanha para esta peça. Sem ela ligada, nada é lido. */
export async function textosDoModelo(db: DrizzleDB, tenantId: string, nome: string | null | undefined, idioma: string | null | undefined): Promise<Array<string | null>> {
  return saudeESegurancaDisponivel() ? lerTextosDoModelo(db, tenantId, nome, idioma) : [];
}

/**
 * O que o cliente lê no modelo do WhatsApp da campanha, que mora em outra tabela: o cabeçalho, o corpo, o rodapé, a frase da oferta, os botões e
 * os cartões.
 */
export async function lerTextosDoModelo(db: DrizzleDB, tenantId: string, nome: string | null | undefined, idioma: string | null | undefined): Promise<Array<string | null>> {
  if (!nome) return [];
  const [l] = linhas(
    await db.execute(sql`
      select to_jsonb(m) as m from whatsapp_template m where m.tenant_id = ${tenantId}::uuid and m.nome = ${nome} order by (m.idioma = ${idioma || 'pt_BR'}) desc, m.idioma limit 1`),
  );
  const m = l?.m as Record<string, unknown> | undefined;
  if (!m) return [];
  const texto = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x : null);
  const dosBotoes = (x: unknown) => (Array.isArray(x) ? x.map((b: { texto?: unknown } | null) => texto(b?.texto)) : []);
  const cartoes = Array.isArray(m.cards) ? (m.cards as Array<{ corpo?: unknown; botoes?: unknown } | null>) : [];
  return [texto(m.cabecalho), texto(m.corpo), texto(m.rodape), texto(m.lto_texto), ...dosBotoes(m.botoes), ...cartoes.flatMap((c) => [texto(c?.corpo), ...dosBotoes(c?.botoes)])];
}

/** O texto que esperava deu lugar ao que foi ao ar. Se falhar aqui, o que foi publicado continua publicado. */
async function foiTrocado(db: DrizzleDB, { tenantId, unidadeId, onde, quemId }: LugarDoTexto, vao: readonly TextoQueVaiAoAr[]): Promise<void> {
  const t = sql`${tenantId}::uuid`;
  const quem = quemId && UUID.test(quemId) ? quemId : null;
  const [um] = vao;
  const esteMesmo =
    onde === 'cupom' && um ? sql`nome = ${um.nome.slice(0, 120)}`
    : onde === 'cardapio' ? sql`(unidade_id is null or unidade_id is not distinct from ${unidadeId}::uuid)`
    : onde === 'campanha' && um?.deId ? sql`de_id = ${um.deId}::uuid`
    // A campanha não tem rascunho e o banner muda de linha a cada gravação: o que esperava é o que a mesma pessoa escreveu de novo.
    : sql`de_id is null and anotado_por is not distinct from ${quem}::uuid`;
  try {
    await db.execute(sql`
      update sst_texto set decisao = 'trocou', decidido_em = clock_timestamp(), decidido_por = ${quem}::uuid,
             decidido_por_nome = (select c.nome from colaborador c where c.id = ${quem}::uuid and c.tenant_id = ${t})
       where tenant_id = ${t} and onde = ${onde} and decidido_em is null and ${esteMesmo}`);
  } catch (e) {
    log.warn(`o texto segurado continua na lista: ${oErro(e)}`);
  }
}
