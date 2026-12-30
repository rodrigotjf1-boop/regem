import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { lerLojas, type Lojas } from '../prazos-pessoas/prazos-pessoas.leitura';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { casoNaLista, FOTOS_DO_CASO, type CasoNaLista, type CasoNaTela } from './acidente-na-tela';
import { lerAfastamentos, lerCasos, lerQuemPodeSer, podeSerDele, type CasoLido, type QuemPodeSer } from './acidentes.leitura';
import { momentoDoCaso, prazosDoAcidente, type Caso } from './contas-do-acidente';
import { AbrirAcidenteDto, AfastamentoDoAcidenteDto, FichaDto, ListaDosAcidentesDto, QualLojaDoAcidenteDto } from './dto/acidente.dto';
import { diaBr, diaComSemana, noDia, plural } from './frases-da-saude';
import { conferirDia, pedidoUsado } from './gravacao-na-pessoa';
import { conferirFoto, guardarFoto, lerFoto, type FotoGuardada } from './saude-acoes.service';
import { quemVeOsAcidentes, SaudeCasoService, type AnotadoNoCaso } from './saude-caso.service';
import {
  anotar, conflito, exigirDisponivel, exigirQueGrave, linhas, naoAchei, naVezDaEmpresa, oQueVe, oQueVeDaPessoa, podeGravar, quemFaz, recusa, UUID, type Executor, type Visao,
} from './saude-trabalho.comum';
import { naoCabeNaFicha } from './so-datas';

// ALGUÉM SE MACHUCOU (fase SS3; mig 642): a lista dos casos, abrir um, a ficha que se completa aos poucos, as fotos do lugar e os dias
// parados, que são os do ponto. O que vai ao contador está em `saude-acidente-contador.service.ts`, e o que falhou, em
// `saude-acidente-depois.service.ts`.
//
// A trilha é lida só pelo presidente e diz QUE mudou: nunca quem se machucou, nem o que foi respondido.

/** Até quanto tempo depois se abre um caso. */
export const MESES_PARA_ABRIR = 12;
/** O relógio de quem anota pode estar adiantado. */
const FOLGA_DO_RELOGIO_MS = 5 * 60_000;
/** Quantos comunicados a lista mostra. Os que pedem alguma coisa aparecem todos. */
export const COMUNICADOS_NA_LISTA = 100;

export type SituacaoNaLista = CasoNaLista['situacao'];
export interface ListaDosAcidentes {
  presidente: boolean;
  podeGravar: boolean;
  /** Para o filtro: só quando quem pede vê mais de uma. */
  lojas: Array<{ id: string; nome: string }>;
  /** `desfeito`: só para o presidente. */
  contagem: Record<'todos' | 'comunicar' | 'com_contador' | 'comunicado', number> & { desfeito?: number };
  linhas: CasoNaLista[];
  /** Quantos o filtro achou: a lista mostra os comunicados mais novos. */
  total: number;
}
export interface QuemPodeSerNaTela {
  loja: { id: string; nome: string };
  lojas: Array<{ id: string; nome: string }>;
  hoje: string;
  /** Até quando para trás se abre um caso. */
  de: string;
  dica: string;
  /** Os da loja primeiro. */
  pessoas: Array<{ id: string; nome: string; sub: string }>;
}

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ORDEM: Record<SituacaoNaLista, number> = { comunicar: 0, com_contador: 1, comunicado: 2, desfeito: 3 };
/** O que está mais perto do prazo primeiro; dos que já acabaram, o mais novo. */
const naOrdem = (a: { l: CasoNaLista; x: CasoLido }, b: { l: CasoNaLista; x: CasoLido }): number =>
  ORDEM[a.l.situacao] - ORDEM[b.l.situacao] || (ORDEM[a.l.situacao] < 2 ? a.x.prazos.comunicar.localeCompare(b.x.prazos.comunicar) : 0);

const subDaPessoa = (p: QuemPodeSer): string => [p.funcao, p.loja?.nome, p.saiuEm ? `saiu em ${diaBr(p.saiuEm)}` : null].filter(Boolean).join(' · ') || 'Sem função no cadastro';

const NAO_CABE = {
  saude: 'Aqui não entra o que o médico disse, nem o que a pessoa tem ou tomou. O papel do médico vai dela direto ao contador.',
  culpa: 'Escreva o que falhou, sem dizer de quem foi a culpa.',
} as const;
/**
 * O que não cabe na ficha, antes de ler o banco: todos os campos de uma vez, com as palavras a tirar de cada um. Elas vão só nos detalhes, que a
 * tela mostra ao lado do campo: a frase é a que um registro de erros guardaria.
 */
export function exigirQueCaiba(textos: Record<string, string | null | undefined>): void {
  const achados = Object.entries(textos).flatMap(([campo, t]) => {
    const x = t ? naoCabeNaFicha(t) : null;
    return x ? [{ campo, ...x }] : [];
  });
  if (!achados.length) return;
  const porque = (['saude', 'culpa'] as const).filter((p) => achados.some((x) => x.porque.includes(p)));
  throw recusa(porque.map((p) => NAO_CABE[p]).join(' '), 'NAO_CABE_NA_FICHA', { palavras: Object.fromEntries(achados.map((x) => [x.campo, x.palavras])) });
}

/** A hora de hoje que ainda não chegou é engano de quem digitou. */
function conferirHora(dia: string, hora: string | null, fuso: string | null, agora: Date): void {
  const quando = hora ? instanteDoRelogio(`${dia}T${hora}`, fusoValido(fuso)) : null;
  if (quando && quando.getTime() > agora.getTime() + FOLGA_DO_RELOGIO_MS) throw recusa('Esta hora ainda não chegou. Confira.', 'HORA_FORA');
}

/** O que a ficha guarda, na ordem da tela, com o nome que vai para a trilha. */
const RESPOSTAS = {
  dia: 'o dia', hora: 'a hora', onde: 'onde foi', fazia: 'o que a pessoa fazia', viu: 'quem viu', parte: 'a parte do corpo', atendida: 'se foi atendida', atendidaOnde: 'onde foi atendida',
  atendidaHora: 'a hora do atendimento', equipamento: 'se usava o equipamento',
} as const satisfies Partial<Record<keyof Caso, string>>;
type Resposta = keyof typeof RESPOSTAS;
/** O equipamento não vai no texto do contador: respondê-lo não deixa velho o que já foi. */
const SO_DAQUI: Resposta = 'equipamento';

@Injectable()
export class SaudeAcidentesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly casos: SaudeCasoService,
    private readonly avulso: PacoteAvulsoService,
  ) {}

  // ─── Ler ─────────────────────────────────────────────────────────────────

  async lista(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<ListaDosAcidentes> {
    exigirDisponivel();
    const f = lerPelaPorta(ListaDosAcidentesDto, consulta);
    const v = await quemVeOsAcidentes(this.db, oQueVe(u, unidade));
    const loja = f.loja?.toLowerCase() ?? null;
    const { todas } = await lerLojas(this.db, v.tenantId, agora);
    if (loja && (v.unidade ? loja !== v.unidade : !todas.some((x) => x.id === loja))) throw naoAcheiALoja();
    const busca = simples((f.busca ?? '').trim());
    const achados = (await lerCasos(this.db, this.avulso, v, agora))
      .map((x) => ({ x, l: casoNaLista(x) }))
      .filter(({ x, l }) => (!loja || x.loja.id === loja) && (!busca || simples([l.nome, l.sub].join(' ')).includes(busca)))
      .sort(naOrdem);
    const quantos = (s: SituacaoNaLista): number => achados.filter(({ l }) => l.situacao === s).length;
    // O que foi aberto por engano não conta em "todos": só aparece quando o presidente pede por ele.
    const doFiltro = achados.filter(({ l }) => (f.situacao ? l.situacao === f.situacao : l.situacao !== 'desfeito'));
    const comunicados = doFiltro.filter(({ l }) => l.situacao === 'comunicado').slice(COMUNICADOS_NA_LISTA);
    return {
      presidente: v.presidente, podeGravar: podeGravar(u), lojas: v.unidade || todas.length < 2 ? [] : todas.map((l) => ({ id: l.id!, nome: l.nome })),
      contagem: {
        todos: achados.length - quantos('desfeito'), comunicar: quantos('comunicar'), com_contador: quantos('com_contador'), comunicado: quantos('comunicado'),
        ...(v.presidente ? { desfeito: quantos('desfeito') } : {}),
      },
      linhas: doFiltro.filter((c) => !comunicados.includes(c)).map(({ l }) => l), total: doFiltro.length,
    };
  }

  /** Quem pode ter se machucado, para o diálogo que abre o caso. */
  async quem(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<QuemPodeSerNaTela> {
    exigirDisponivel();
    exigirQueGrave(u);
    const pedida = lerPelaPorta(QualLojaDoAcidenteDto, consulta).loja?.toLowerCase() ?? null;
    const v = await quemVeOsAcidentes(this.db, oQueVe(u, unidade));
    const lojas = await lerLojas(this.db, v.tenantId, agora);
    if (!lojas.todas.length) throw conflito('A empresa ainda não tem loja cadastrada.', 'SEM_LOJA');
    const l = aLoja(v, lojas, pedida ?? v.unidade ?? lojas.todas[0].id!);
    const pessoas = await lerQuemPodeSer(this.db, v, lojas, l.id!, { de: somarDias(l.hoje, -7), ate: l.hoje }, agora);
    const daqui = (p: QuemPodeSer): number => (p.loja?.id === l.id ? 0 : 1);
    return {
      loja: { id: l.id!, nome: l.nome }, lojas: v.unidade || lojas.todas.length < 2 ? [] : lojas.todas.map((x) => ({ id: x.id!, nome: x.nome })), hoje: l.hoje, de: somarMeses(l.hoje, -MESES_PARA_ABRIR),
      dica: 'Quem trabalha sem ser empregado (PJ, MEI, diarista) não está aqui. Se foi com um deles, fale com o contador hoje.',
      pessoas: [...pessoas].sort((a, b) => daqui(a) - daqui(b)).map((p) => ({ id: p.id, nome: p.nome, sub: subDaPessoa(p) })),
    };
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<CasoNaTela> {
    exigirDisponivel();
    return this.casos.naTela(u, unidade, id, agora);
  }

  async verFoto(u: AuthUser, unidade: string | null, id: string, foto: string, agora = new Date()): Promise<FotoGuardada> {
    exigirDisponivel();
    const { x } = await this.casos.ler(this.db, u, unidade, id, agora);
    const [f] = UUID.test(foto)
      ? linhas(await this.db.execute(sql`select id::text as id from sst_foto where id = ${foto}::uuid and tenant_id = ${u.tenantId}::uuid and acidente_id = ${x.id}::uuid`))
      : [];
    if (!f) throw naoAchei('Esta foto não está mais aqui. Abra de novo.', 'FOTO_NAO_ENCONTRADA');
    return lerFoto(this.db, u.tenantId, f.id, 'Foto do lugar');
  }

  // ─── Abrir ───────────────────────────────────────────────────────────────

  /** Só quem, onde e quando: o resto se responde depois de a pessoa ser atendida. */
  async abrir(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(AbrirAcidenteDto, corpo);
    const [loja, pessoa, hora] = [d.loja.toLowerCase(), d.pessoa.toLowerCase(), d.hora ?? null];
    const { id, ...r } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const v = await quemVeOsAcidentes(tx, oQueVeDaPessoa(u, unidade));
      const ja = await this.mesmoToque(tx, u, { loja, pessoa, dia: d.dia, hora, pedido: d.pedido });
      if (ja) return { id: ja, feito: 'Já estava aberto.', repetido: true };
      const lojas = await lerLojas(tx, v.tenantId, agora, d.dia);
      const l = aLoja(v, lojas, loja);
      conferirDia(d.dia, { de: somarMeses(l.hoje, -MESES_PARA_ABRIR), ate: l.hoje });
      conferirHora(d.dia, hora, lojas.fusoDe(loja), agora);
      const ela = (await lerQuemPodeSer(tx, v, lojas, loja, { de: somarDias(d.dia, -1), ate: d.dia }, agora)).find((p) => p.id === pessoa);
      if (!ela)
        throw recusa(
          v.presidente ? 'Esta pessoa não está no cadastro como empregada.' : 'Esta pessoa não é da sua loja, nem estava na escala dela nesse dia. Confira o dia, ou fale com o presidente.',
          'PESSOA_FORA_DA_LOJA',
        );
      if (ela.saiuEm && ela.saiuEm < d.dia) throw recusa(`${ela.nome} saiu em ${diaBr(ela.saiuEm)}. Confira o dia.`, 'DIA_FORA');
      await this.conferirUmSo(tx, v, pessoa, d.dia, hora);
      const quem = quemFaz(u);
      const [novo] = linhas(
        await tx.execute(sql`
          insert into sst_acidente (tenant_id, unidade_id, colaborador_id, dia, hora, pedido, anotado_por, anotado_por_nome, anotado_em, atualizado_em)
          select ${v.tenantId}::uuid, ${loja}::uuid, ${pessoa}::uuid, ${d.dia}::date, ${hora}::time, ${d.pedido}::uuid, ${quem.id}::uuid, ${quem.nome}, e.em, e.em from (select clock_timestamp() as em) e
          returning id::text as id`),
      );
      await anotar(this.auditoria, tx, u, 'acidente', { dia: d.dia }, { unidadeId: loja, soPresidente: true });
      const { comunicar } = prazosDoAcidente(d.dia, null, l.feriadosDaCidade);
      return {
        id: novo.id as string, repetido: false,
        feito: `Caso aberto. ${
          comunicar > l.hoje ? `A loja tem até ${diaComSemana(comunicar, l.hoje)} para comunicar.`
            : comunicar === l.hoje ? 'O prazo para comunicar é hoje.' : `O prazo para comunicar passou ${noDia(comunicar, l.hoje)}: comunique hoje.`
        }`,
      };
    });
    return { ...r, pendente: false, caso: await this.casos.comoFicou(u, unidade, id, agora) };
  }

  /** O toque que a rede repetiu, mesmo que a ficha já tenha mudado desde então. */
  private async mesmoToque(tx: Executor, u: AuthUser, d: { loja: string; pessoa: string; dia: string; hora: string | null; pedido: string }): Promise<string | null> {
    const [ja] = linhas(
      await tx.execute(sql`
        select id::text as id, unidade_id::text as loja, colaborador_id::text as pessoa, to_char(dia, 'YYYY-MM-DD') as dia, to_char(hora, 'HH24:MI') as hora, anotado_por::text as por,
               atualizado_em > anotado_em as mudou
          from sst_acidente where tenant_id = ${u.tenantId}::uuid and pedido = ${d.pedido}::uuid`),
    );
    if (!ja) return null;
    const mesmoDia = ja.mudou || (ja.dia === d.dia && (ja.hora ?? null) === d.hora);
    if (ja.loja !== d.loja || ja.pessoa !== d.pessoa || ja.por !== quemFaz(u).id || !mesmoDia) throw pedidoUsado();
    return ja.id;
  }

  /** O mesmo acidente não se comunica duas vezes: no mesmo dia, só outra hora diz que foi outro. */
  private async conferirUmSo(tx: Executor, v: Visao, pessoa: string, dia: string, hora: string | null, menos: string | null = null): Promise<void> {
    const mesmo = linhas(
      await tx.execute(sql`
        select id::text as id, unidade_id::text as loja, to_char(hora, 'HH24:MI') as hora from sst_acidente
         where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${pessoa}::uuid and dia = ${dia}::date and desfeito_em is null and id is distinct from ${menos}::uuid order by ordem`),
    ).find((x) => x.hora === null || hora === null || x.hora === hora);
    if (!mesmo) return;
    if (v.unidade && mesmo.loja !== v.unidade) throw conflito('Esta pessoa já tem uma ficha desse dia que não é da sua loja. Fale com o presidente.', 'JA_ABERTO');
    throw conflito('Já há um caso desta pessoa nesse dia. Se foram dois acidentes, diga a hora de cada um.', 'JA_ABERTO', { id: mesmo.id });
  }

  // ─── A ficha ─────────────────────────────────────────────────────────────

  /** O que não veio fica como está, e o que veio nulo se apaga. */
  async ficha(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { versao, ...d } = lerPelaPorta(FichaDto, corpo);
    exigirQueCaiba({ onde: d.onde, fazia: d.fazia, viu: d.viu, atendidaOnde: d.atendidaOnde });
    return this.casos.noCaso(u, unidade, id, agora, async (tx, x, v) => {
      const c = x.caso;
      const novo = {
        dia: d.dia ?? c.dia, hora: fica(d.hora, c.hora), onde: fica(d.onde, c.onde), fazia: fica(d.fazia, c.fazia), viu: fica(d.viu, c.viu), parte: fica(d.parte, c.parte),
        atendida: fica(d.atendida, c.atendida), atendidaOnde: fica(d.atendidaOnde, c.atendidaOnde), atendidaHora: fica(d.atendidaHora, c.atendidaHora), equipamento: fica(d.equipamento, c.equipamento),
      };
      if (!novo.atendida) {
        if (d.atendidaOnde || d.atendidaHora) throw recusa('Diga antes que a pessoa foi atendida.', 'ATENDIDA');
        novo.atendidaOnde = novo.atendidaHora = null;
      }
      const mudou = (Object.keys(RESPOSTAS) as Resposta[]).filter((k) => novo[k] !== c[k]);
      if (!mudou.length) return { feito: 'Já estava assim.', repetido: true };
      this.casos.conferirVersao(x, versao);
      if (mudou.includes('dia')) {
        conferirDia(novo.dia, { de: somarMeses(x.loja.hoje, -MESES_PARA_ABRIR), ate: x.loja.hoje });
        if (c.numeroEm && novo.dia > c.numeroEm) throw recusa(`O acidente não pode ser depois da comunicação, que saiu em ${diaBr(c.numeroEm)}.`, 'DIA_FORA');
      }
      if (mudou.includes('dia') || mudou.includes('hora')) {
        conferirHora(novo.dia, novo.hora, x.loja.fuso, agora);
        await this.conferirUmSo(tx, v, x.pessoa.id, novo.dia, novo.hora, x.id);
      }
      // O dia mudou, e o afastamento que estava na ficha não pode mais ser deste acidente: ele continua no ponto.
      const solta = x.afastamento !== null && !podeSerDele(x.afastamento.primeiroDia, novo.dia);
      const vaiAoContador = mudou.some((k) => k !== SO_DAQUI);
      await tx.execute(sql`
        update sst_acidente set dia = ${novo.dia}::date, hora = ${novo.hora}::time, onde = ${novo.onde}, fazia = ${novo.fazia}, viu = ${novo.viu}, parte = ${novo.parte},
               atendida = ${novo.atendida}::boolean, atendida_onde = ${novo.atendidaOnde}, atendida_hora = ${novo.atendidaHora}::time, equipamento = ${novo.equipamento},
               afastamento_id = ${solta ? null : (x.afastamento?.id ?? null)}::uuid, atualizado_em = ${vaiAoContador ? sql`clock_timestamp()` : sql`atualizado_em`}
         where id = ${x.id}::uuid and tenant_id = ${v.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'acidente_ficha', { campos: mudou.map((k) => RESPOSTAS[k]) }, { unidadeId: x.loja.id, soPresidente: true });
      const pronta = momentoDoCaso(c) === 'ficha' && momentoDoCaso({ ...c, ...novo }) === 'comunicar';
      return { feito: pronta ? 'Guardado. Falta mandar ao contador, com o seu PIN.' : 'Guardado na ficha.' };
    });
  }

  /** A foto do lugar, sem a pessoa. Fica aqui: não vai ao contador nem a nenhuma IA. */
  async foto(u: AuthUser, unidade: string | null, id: string, corpo: unknown, arquivo?: { buffer?: Buffer }, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    if (!arquivo?.buffer?.length) throw recusa('Escolha a foto do lugar.', 'ARQUIVO_INVALIDO');
    const f = conferirFoto(arquivo.buffer);
    return this.casos.noCaso(u, unidade, id, agora, async (tx, x) => {
      const guardadas = linhas(await tx.execute(sql`select arquivo_sha256 as hash from sst_foto where tenant_id = ${u.tenantId}::uuid and acidente_id = ${x.id}::uuid`));
      if (guardadas.length >= FOTOS_DO_CASO && !guardadas.some((g) => g.hash === f.hash)) throw conflito(`Cabem ${FOTOS_DO_CASO} fotos. Tire uma para mandar outra.`, 'FOTOS_DEMAIS');
      if (!(await guardarFoto(tx, u, { acidenteId: x.id }, f))) return { feito: 'Esta foto já estava guardada.', repetido: true };
      await anotar(this.auditoria, tx, u, 'acidente_foto', {}, { unidadeId: x.loja.id, soPresidente: true });
      return { feito: 'Foto guardada na ficha.' };
    });
  }

  /** Apagada de verdade: a foto pode ter saído com alguém nela. */
  async tirarFoto(u: AuthUser, unidade: string | null, id: string, foto: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    return this.casos.noCaso(u, unidade, id, agora, async (tx, x) => {
      const [saiu] = UUID.test(foto)
        ? linhas(await tx.execute(sql`delete from sst_foto where id = ${foto}::uuid and tenant_id = ${u.tenantId}::uuid and acidente_id = ${x.id}::uuid returning id`))
        : [];
      if (!saiu) return { feito: 'Esta foto já não estava na ficha.', repetido: true };
      await anotar(this.auditoria, tx, u, 'acidente_foto_tirada', {}, { unidadeId: x.loja.id, soPresidente: true });
      return { feito: 'Foto apagada.' };
    });
  }

  /** Quais dias parados são deste acidente. O afastamento é o do ponto: a ficha só aponta para ele. */
  async afastamento(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(AfastamentoDoAcidenteDto, corpo);
    const novo = d.afastamento?.toLowerCase() ?? null;
    return this.casos.noCaso(u, unidade, id, agora, async (tx, x) => {
      if (novo === (x.afastamento?.id ?? null)) return { feito: 'Já estava assim.', repetido: true };
      this.casos.conferirVersao(x, d.versao);
      const a = novo ? (await lerAfastamentos(tx, u.tenantId, x)).find((y) => y.id === novo) : null;
      if (a === undefined) throw recusa('Este afastamento não está no ponto desta pessoa, ou não é deste acidente. Abra de novo.', 'AFASTAMENTO_FORA');
      await tx.execute(sql`update sst_acidente set afastamento_id = ${novo}::uuid where id = ${x.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'acidente_dias', { ligado: a !== null }, { unidadeId: x.loja.id, soPresidente: true });
      return { feito: a ? `Anotado: ${plural(a.dias, 'dia', 'dias')}, pelo que está no ponto.` : 'Saiu da ficha. No ponto, o afastamento continua.' };
    });
  }

  /** "Abri errado": a pessoa errada, ou o mesmo caso em dobro. O que já foi ao contador é cancelado, e ele fica sabendo. */
  async desfazer(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<AnotadoNoCaso> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    return this.casos.noCaso(
      u, unidade, id, agora,
      async (tx, x) => {
        if (x.caso.numero) throw conflito('Este acidente já foi comunicado e não sai da lista. Se o número é de outro caso, tire o número antes.', 'JA_COMUNICADO');
        const quem = quemFaz(u);
        await tx.execute(sql`
          update sst_acidente set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome} where id = ${x.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        const levar = await this.avulso.cancelar(tx, u.tenantId, 'acidente', x.id);
        await anotar(this.auditoria, tx, u, 'acidente_desfeito', {}, { unidadeId: x.loja.id, soPresidente: true });
        return { feito: levar.length ? 'O caso saiu da lista. O contador recebe o aviso de que não precisa comunicar.' : 'O caso saiu da lista.', levar };
      },
      { feito: 'Já estava fora da lista.', repetido: true },
    );
  }
}

/** Ausente, fica como está. Nulo, apaga a resposta. */
const fica = <T>(dito: T | undefined, estava: T): T => (dito === undefined ? estava : dito);

const naoAcheiALoja = () => naoAchei('Esta loja não está na sua lista.', 'LOJA_NAO_ENCONTRADA');
/** A loja onde foi. O gerente só abre na dele: fora do acesso, de outra empresa ou inexistente, a mesma resposta. */
function aLoja(v: Visao, lojas: Lojas, id: string) {
  const l = lojas.todas.find((x) => x.id === id);
  if (!l || (!v.presidente && id !== v.unidade)) throw naoAcheiALoja();
  return l;
}
