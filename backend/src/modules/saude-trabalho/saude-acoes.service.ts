import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256, type MimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { AcaoDto, AcaoFeitaDto } from './dto/loja.dto';
import { diaBr } from './frases-da-saude';
import { conferirDia, pedidoUsado } from './gravacao-na-pessoa';
import type { AcaoLida, LojaLida } from './loja.leitura';
import { abrirLoja, naLoja, pessoaDaLoja, type AnotadoNaLoja } from './na-loja';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, naoAchei, quemFaz, recusa, UUID, uuidOuNada, type Executor } from './saude-trabalho.comum';
import { naoCabeNaFicha } from './so-datas';

/** Até quando se marca uma ação, e até onde se anota para trás o dia em que ela foi feita. */
export const MESES_DA_ACAO = 24;
export const MESES_DA_FEITA = 12;
const NAO_CABE = { saude: 'sem nada sobre a saúde de alguém', culpa: 'sem dizer de quem foi a culpa' } as const;

/** AS AÇÕES DO PROGRAMA DE RISCOS: o que falta fazer, com dono e data. Quem anota é sempre uma pessoa. */
@Injectable()
export class SaudeAcoesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async criar(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(AcaoDto, corpo);
    // Quais são vai nos detalhes, que a tela mostra ao lado do campo: nunca na frase nem na trilha.
    const fora = naoCabeNaFicha(d.oQue);
    if (fora) throw recusa(`Escreva só o que falta fazer, ${fora.porque.map((p) => NAO_CABE[p]).join(' e ')}.`, 'NAO_CABE_NA_FICHA', { palavras: { oQue: fora.palavras } });
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const { anotacao, repetido } = await novaAcao(tx, u, l, { ...d, acidenteId: null });
      if (repetido) return { feito: 'Já estava anotado.', repetido, anotacao };
      await anotar(this.auditoria, tx, u, 'acao', { oQue: d.oQue, ate: d.ate }, { unidadeId: l.loja.id });
      return { feito: `Anotado. ${pessoaDaLoja(l, d.quem).p.nome} tem até ${diaBr(d.ate)}.`, anotacao };
    });
  }

  /** "Já foi feita": o dia e, se quiser, a foto de como ficou. A foto também entra depois, enquanto não houver uma. */
  async feita(u: AuthUser, unidade: string | null, loja: string, acao: string, corpo: unknown, arquivo?: { buffer?: Buffer }, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { dia } = lerPelaPorta(AcaoFeitaDto, corpo);
    const foto = arquivo?.buffer?.length ? conferirFoto(arquivo.buffer) : null;
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const a = acharAcao(l, acao);
      const { hoje } = l.loja;
      if (a.feitaEm) {
        if (a.feitaEm !== dia) throw conflito(`Esta ação já foi feita em ${diaBr(a.feitaEm)}. Se o dia está errado, tire e anote de novo.`, 'JA_FEITA');
        if (!foto) return { feito: 'Já estava anotado.', repetido: true, anotacao: a.id };
      } else conferirDia(dia, { de: somarMeses(hoje, -MESES_DA_FEITA), ate: hoje });
      const quem = quemFaz(u);
      if (!a.feitaEm)
        await tx.execute(sql`
          update sst_acao set feita_em = ${dia}::date, feita_por = ${quem.id}::uuid, feita_por_nome = ${quem.nome} where id = ${a.id}::uuid and tenant_id = ${u.tenantId}::uuid and feita_em is null`);
      if (foto && !(await guardarFoto(tx, u, { acaoId: a.id }, foto))) return { feito: 'A foto já estava guardada.', repetido: true, anotacao: a.id };
      await anotar(this.auditoria, tx, u, 'acao_feita', { oQue: a.oQue, dia, foto: foto !== null }, { unidadeId: l.loja.id });
      return { feito: foto ? 'Feita, com a foto guardada.' : 'Feita.', anotacao: a.id };
    });
  }

  async desfazer(u: AuthUser, unidade: string | null, loja: string, acao: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    const id = uuidOuNada(acao);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const [linha] = linhas(
        await tx.execute(sql`select o_que, desfeito_em is not null as desfeita from sst_acao where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${l.loja.id}::uuid`),
      );
      if (!linha) throw naoAcheiAAcao();
      if (linha.desfeita) return { feito: 'Já estava fora da lista.', repetido: true };
      const quem = quemFaz(u);
      await tx.execute(sql`update sst_acao set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome} where id = ${id}::uuid`);
      await anotar(this.auditoria, tx, u, 'acao_tirada', { oQue: linha.o_que }, { unidadeId: l.loja.id });
      return { feito: 'A ação saiu da lista.' };
    });
  }

  /** A foto de uma ação, para quem vê a loja. A do lugar de um acidente é de outra porta, com a régua dela. */
  async verFoto(u: AuthUser, unidade: string | null, loja: string, foto: string, agora = new Date()): Promise<FotoGuardada> {
    exigirDisponivel();
    const { l } = await abrirLoja(this.db, u, unidade, loja, agora);
    const a = l.acoes.find((x) => x.fotoId === String(foto).toLowerCase());
    if (!a) throw naoAcheiAFoto();
    return lerFoto(this.db, u.tenantId, a.fotoId!, a.oQue);
  }
}

// ─── O que o acidente também usa ─────────────────────────────────────────────

const naoAcheiAAcao = () => naoAchei('Esta ação não está mais na lista. Abra de novo.', 'ACAO_NAO_ENCONTRADA');
const naoAcheiAFoto = () => naoAchei('Esta foto não está mais aqui. Abra de novo.', 'FOTO_NAO_ENCONTRADA');
function acharAcao(l: LojaLida, id: string): AcaoLida {
  const a = l.acoes.find((x) => x.id === String(id).toLowerCase());
  if (!a) throw naoAcheiAAcao();
  return a;
}

/** A ação nova, com dono da loja e data para a frente. O mesmo toque devolve a que já está. */
export async function novaAcao(
  tx: Executor, u: AuthUser, l: LojaLida, d: { oQue: string; quem: string; ate: string; pedido: string; acidenteId: string | null },
): Promise<{ anotacao: string; repetido: boolean }> {
  const { p } = pessoaDaLoja(l, d.quem);
  const [ja] = linhas(
    await tx.execute(sql`
      select id::text as id, unidade_id::text as loja, anotado_por::text as por, o_que, quem_id::text as quem, to_char(ate, 'YYYY-MM-DD') as ate, acidente_id::text as acidente from sst_acao
       where tenant_id = ${u.tenantId}::uuid and pedido = ${d.pedido}::uuid limit 1`),
  );
  const quem = quemFaz(u);
  if (ja) {
    if (ja.loja !== l.loja.id || ja.por !== quem.id || ja.o_que !== d.oQue || ja.quem !== p.id || ja.ate !== d.ate || (ja.acidente ?? null) !== d.acidenteId) throw pedidoUsado();
    return { anotacao: ja.id, repetido: true };
  }
  conferirDia(d.ate, { de: l.loja.hoje, ate: somarMeses(l.loja.hoje, MESES_DA_ACAO) });
  const [nova] = linhas(
    await tx.execute(sql`
      insert into sst_acao (tenant_id, unidade_id, o_que, quem_id, quem, ate, acidente_id, pedido, anotado_por, anotado_por_nome)
      values (${u.tenantId}::uuid, ${l.loja.id}::uuid, ${d.oQue}, ${p.id}::uuid, ${p.nome.slice(0, 60)}, ${d.ate}::date, ${d.acidenteId}::uuid, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome})
      returning id::text as id`),
  );
  return { anotacao: nova.id, repetido: false };
}

export interface FotoParaGuardar {
  bytes: Buffer;
  mime: MimeDoPapel;
  hash: string;
}
/** Só foto: o que ela mostra é o lugar, nunca um papel. */
export function conferirFoto(bytes: Buffer): FotoParaGuardar {
  const mime = mimeDoPapel(bytes);
  if (!mime || mime === 'application/pdf') throw recusa('Mande uma foto (JPG, PNG ou WebP).', 'ARQUIVO_INVALIDO');
  return { bytes, mime, hash: sha256(bytes) };
}
/** Falso: esta mesma foto já estava guardada. */
export async function guardarFoto(tx: Executor, u: AuthUser, de: { acaoId: string } | { acidenteId: string }, f: FotoParaGuardar): Promise<boolean> {
  const acaoId = 'acaoId' in de ? de.acaoId : null;
  const acidenteId = 'acidenteId' in de ? de.acidenteId : null;
  const guardadas = linhas(
    await tx.execute(sql`
      select arquivo_sha256 from sst_foto where tenant_id = ${u.tenantId}::uuid and ${acaoId ? sql`acao_id = ${acaoId}::uuid` : sql`acidente_id = ${acidenteId}::uuid`}`),
  );
  if (guardadas.some((x) => x.arquivo_sha256 === f.hash)) return false;
  if (acaoId && guardadas.length) throw conflito('Já há uma foto desta ação.', 'FOTO_JA_GUARDADA');
  const quem = quemFaz(u);
  await tx.execute(sql`
    insert into sst_foto (tenant_id, acao_id, acidente_id, arquivo, arquivo_mime, arquivo_bytes, arquivo_sha256, enviado_por, enviado_por_nome)
    values (${u.tenantId}::uuid, ${acaoId}::uuid, ${acidenteId}::uuid, ${f.bytes}, ${f.mime}, ${f.bytes.length}, ${f.hash}, ${quem.id}::uuid, ${quem.nome})`);
  return true;
}
export interface FotoGuardada {
  bytes: Buffer;
  mime: MimeDoPapel;
  nome: string;
}
export async function lerFoto(ex: Executor, tenantId: string, id: string, nome: string): Promise<FotoGuardada> {
  const [f] = UUID.test(id) ? linhas(await ex.execute(sql`select arquivo, arquivo_mime from sst_foto where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`)) : [];
  if (!f) throw naoAcheiAFoto();
  return { bytes: f.arquivo, mime: f.arquivo_mime, nome: nomeDoArquivoDoPapel(nome, f.arquivo_mime) };
}
