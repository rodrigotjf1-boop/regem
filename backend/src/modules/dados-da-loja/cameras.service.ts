import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { uuids } from './a-pessoa';
import { Cifrado, abrirArquivo, cifrarArquivo } from './arquivo-guardado';
import { CamerasLidas, aEquipeQuePodeVer, aEquipeSabe, documentosQueValem, lerCameras, osAvisos, quemPodeVer } from './cameras-lidas';
import * as cf from './cameras.frases';
import {
  Acerto, CIDADES_DA_PLACA, LUGARES_DA_PLACA, LeiDaPlaca, Lugar, LugarDaPlaca, LugarIntimo, PapelDeQuemVe, SituacaoDasCameras, leiDaPlaca, lugarIntimo, oQueElaPega, paraAcertar, recusaDaCamera,
  situacaoDasCameras, temEnderecoOuSenha,
} from './cameras.regras';
import {
  TEXTOS, UUID, conflito, ehPresidente, exigirDaLoja, linhas, lojaDaEscrita, lojasVisiveis, naoAchei, nomeDoAutor, papelDe, proibido, recusar, type Executor, type Loja,
} from './dados.comum';
import { Faixa, LinhaDeDados, dataInteira } from './dados.frases';
import type { AcertarCameraDto, ConferiCamerasDto, MudarCamerasDto } from './dto/cameras.dto';
import { AjustesLidos, lerAjustes } from './os-ajustes';
import { EXTENSAO, Papel } from './papeis.service';
import type { LojaNaTela } from './pedidos-leitura.service';
import { gerarPlaca } from './placa-pdf';
import { AcaoNaTrilha, VezDoPedidoService } from './vez-do-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que a gaveta "Mudar" abre preenchido, e devolve inteiro ao salvar. */
export interface EstadoDasCameras {
  cameras: { id: string; lugar: Lugar; nome: string | null; mostra: string | null; pegaPorta: boolean }[];
  quem: { id: string; papel: PapelDeQuemVe; nome: string | null; colaboradorId: string | null }[];
  placas: { lugar: LugarDaPlaca; postaEm: string }[];
  guardaDias: number | null;
  som: boolean | null;
  avisoDocumentoId: string | null;
}
type ComFoto = cf.LinhaDaLista & { foto: string | null };
export interface CamerasDaLoja extends LojaNaTela {
  versao: number;
  tem: boolean | null;
  onde: string;
  faixa: Faixa;
  situacao: SituacaoDasCameras;
  acertar: Acerto[];
  cameras: ComFoto[];
  placas: ComFoto[];
  lei: LeiDaPlaca;
  combinado: LinhaDeDados[];
  /** De quantos em quantos meses a pergunta volta. */
  deNovo: number;
  estado: EstadoDasCameras;
  opcoes: { equipe: { id: string; nome: string; detalhe: string }[]; avisos: { id: string; titulo: string }[] };
}
export interface CamerasNaTela {
  papel: 'presidente' | 'gerente';
  lojas: (LojaNaTela & { situacao: SituacaoDasCameras; acertos: number })[];
  /** A loja aberta: a pedida ou, sem escolha, a que mais precisa de alguém. */
  loja: CamerasDaLoja | null;
}

/** Tudo o que a tela mostra de uma loja, do que já foi lido. A avaliação do Mister monta a loja inventada por aqui (ERR-639). */
export function camerasDaLoja(
  l: LojaNaTela, c: CamerasLidas,
  o: { combinado: number; meses: number; eu: string; equipe: cf.AEquipeSabe; lei: LeiDaPlaca; opcoes: CamerasDaLoja['opcoes'] },
): CamerasDaLoja {
  const { combinado, meses, eu, equipe, lei, opcoes } = o;
  const comFoto = (x: cf.LinhaDaLista, id: string | undefined): ComFoto => ({ ...x, foto: (id && c.fotos.get(id)) || null });
  return {
    id: l.id, nome: l.nome, hoje: l.hoje, versao: c.versao, tem: c.tem,
    onde: cf.ondeEQuando(l.nome, c.conferidaEm),
    faixa: cf.faixaDasCameras(c, combinado, meses, l.hoje),
    situacao: situacaoDasCameras(c, combinado, meses, l.hoje),
    acertar: paraAcertar(c, combinado),
    cameras: cf.ondeTemCamera(c).map((x) => comFoto(x, x.id)),
    placas: cf.asPlacas(c).map((x) => comFoto(x, c.placas.find((p) => p.lugar === x.id)?.id)),
    lei: { ...lei, lidaEm: lei.lidaEm && dataInteira(lei.lidaEm) },
    combinado: cf.oCombinado(c, { combinado, meses, hoje: l.hoje, eu, equipe }),
    deNovo: meses,
    estado: {
      cameras: c.cameras.map((x) => ({ ...x })), quem: c.quem.map(({ saiu: _, ...q }) => q), placas: c.placas.map(({ lugar: onde, postaEm }) => ({ lugar: onde, postaEm })),
      guardaDias: c.guardaDias, som: c.som, avisoDocumentoId: equipe.titulo === null ? null : c.avisoId,
    },
    opcoes,
  };
}

/** Antes disso, a data de uma placa é engano de digitação. */
const NUNCA_ANTES_DE = '2000-01-01';
const NA_ORDEM: readonly SituacaoDasCameras[] = ['acertar', 'sem_resposta', 'perguntar', 'certa', 'sem_camera'];
const limpo = (t: string | null | undefined): string | null => (t ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim() || null;

/** O que a loja disse, como está gravado ou como veio no corpo. Sem o id, a linha é nova. */
interface OEstado {
  tem: boolean | null;
  guardaDias: number | null;
  som: boolean | null;
  avisoId: string | null;
  cameras: readonly { id: string | null; lugar: Lugar; nome: string | null; mostra: string | null; pegaPorta: boolean }[];
  quem: readonly { id: string | null; papel: PapelDeQuemVe; nome: string | null; colaboradorId: string | null }[];
  placas: readonly { lugar: LugarDaPlaca; postaEm: string }[];
}
/** O estado inteiro num texto só, sem os ids: dois iguais são o mesmo "Guardar" (V149). */
const resumo = (x: OEstado): string =>
  JSON.stringify([
    x.tem, x.guardaDias, x.som, x.avisoId,
    x.cameras.map((c) => JSON.stringify([c.lugar, c.nome, c.mostra, c.pegaPorta])).sort(),
    x.quem.map((q) => JSON.stringify([q.papel, q.papel === 'equipe' ? null : q.nome, q.colaboradorId])).sort(),
    x.placas.map((p) => `${p.lugar} ${p.postaEm}`).sort(),
  ]);

/**
 * AS CÂMERAS DE CADA LOJA (fase CD2; CD-8 e CD-9): o que a loja combinou, o que falta acertar e a placa. Esta peça não vê, não recebe e não guarda
 * imagem de câmera; a única foto é a da câmera no teto e a da placa na parede, tirada pela loja.
 *
 * O presidente (e o C&O) cuida de todas; o gerente, da loja dele, quando o ajuste deixa. Toda gravação segura a linha da loja, confere a versão que a
 * pessoa viu (V141) e conta como conferência: a pergunta volta tantos meses depois.
 */
@Injectable()
export class CamerasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly regras: VencimentoRegrasService,
  ) {}

  /** Quem cuida das câmeras. Os ajustes voltam lidos: os dias combinados e de quantos em quantos meses se pergunta. */
  private async exigirQueCuida(u: AuthUser): Promise<AjustesLidos> {
    exigirDaLoja(u);
    const ajustes = await lerAjustes(this.db, u.tenantId);
    if (!ehPresidente(u) && !ajustes.gerenteCameras) throw proibido(TEXTOS.camerasDoPresidente, 'CAMERAS_DO_PRESIDENTE');
    return ajustes;
  }

  // ── ler ──────────────────────────────────────────────────────────────────────────────────────────────

  async ver(u: AuthUser, unidade: string | null, lojaId: string | undefined, agora = new Date()): Promise<CamerasNaTela> {
    const ajustes = await this.exigirQueCuida(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const lidas = await lerCameras(this.db, u.tenantId, lojas.map((l) => l.id));
    const contadas = lojas.map((l) => {
      const c = lidas.get(l.id) as CamerasLidas;
      const hoje = dataNoFusoDaLoja(agora, l.fuso);
      return { id: l.id, nome: l.nome, hoje, c, situacao: situacaoDasCameras(c, ajustes.guardaImagemDias, ajustes.perguntarMeses, hoje), acertos: paraAcertar(c, ajustes.guardaImagemDias).length };
    });
    if (lojaId && !contadas.some((x) => x.id === lojaId)) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const aberta = lojaId
      ? contadas.find((x) => x.id === lojaId)
      : [...contadas].sort((a, b) => NA_ORDEM.indexOf(a.situacao) - NA_ORDEM.indexOf(b.situacao) || b.acertos - a.acertos)[0];
    return {
      papel: papelDe(u),
      lojas: contadas.map(({ c: _, ...l }) => l),
      loja: aberta ? await this.daLoja(u, aberta, aberta.c, ajustes) : null,
    };
  }

  private async daLoja(u: AuthUser, l: LojaNaTela, c: CamerasLidas, a: AjustesLidos): Promise<CamerasDaLoja> {
    const equipe = await aEquipeSabe(this.db, u.tenantId, l.id, c.avisoId);
    const lugar = (await this.regras.lugaresDasLojas(u.tenantId, [l.id], CIDADES_DA_PLACA as any)).get(l.id)?.lugar ?? null;
    const opcoes = { equipe: await aEquipeQuePodeVer(this.db, u, l.id), avisos: await osAvisos(this.db, u.tenantId, l.id) };
    return camerasDaLoja(l, c, { combinado: a.guardaImagemDias, meses: a.perguntarMeses, eu: u.colaboradorId, equipe, lei: leiDaPlaca(lugar), opcoes });
  }

  /** A foto da câmera no teto ou a da placa, de uma loja que a pessoa vê. */
  async foto(u: AuthUser, unidade: string | null, id: string): Promise<Papel> {
    await this.exigirQueCuida(u);
    if (!UUID.test(id)) throw naoAchei(TEXTOS.semFoto, 'SEM_ARQUIVO');
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const [l] = linhas(
      await this.db.execute(sql`
        select a.tipo, a.mime, a.conteudo, coalesce(c.unidade_id, p.unidade_id)::text as loja
          from dados_anexo a left join dados_camera c on c.id = a.camera_id and c.tenant_id = a.tenant_id left join dados_camera_placa p on p.id = a.placa_id and p.tenant_id = a.tenant_id
         where a.id = ${id}::uuid and a.tenant_id = ${u.tenantId}::uuid and a.caso_id is null`),
    );
    if (!l || !lojas.some((x) => x.id === l.loja)) throw naoAchei(TEXTOS.semFoto, 'SEM_ARQUIVO');
    return { nome: `foto-da-${l.tipo}.${EXTENSAO[l.mime] ?? 'jpg'}`, mime: l.mime, bytes: abrirArquivo(l.conteudo) };
  }

  /** A placa de 30 por 30 centímetros, pronta para a gráfica. */
  async placa(u: AuthUser): Promise<Papel> {
    await this.exigirQueCuida(u);
    return { nome: 'placa-das-cameras-30x30cm.pdf', mime: 'application/pdf', bytes: await gerarPlaca() };
  }

  // ── gravar ───────────────────────────────────────────────────────────────────────────────────────────

  /** Uma fila por loja: segura a linha dela e lê como está agora. A que ninguém respondeu nasce aqui, com a versão zero. */
  private naVezDaLoja<T>(u: AuthUser, loja: Loja, fn: (tx: any, antes: CamerasLidas) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await tx.execute(sql`insert into dados_camera_loja (tenant_id, unidade_id, versao) values (${u.tenantId}::uuid, ${loja.id}::uuid, 0) on conflict (tenant_id, unidade_id) do nothing`);
        await tx.execute(sql`select 1 from dados_camera_loja where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid for update`);
        return fn(tx, (await lerCameras(tx, u.tenantId, [loja.id])).get(loja.id) as CamerasLidas);
      }),
    );
  }

  private async guardarALoja(tx: any, u: AuthUser, loja: Loja, hoje: string, campos: readonly SQL[], acao: AcaoNaTrilha, detalhe: Record<string, unknown>): Promise<{ versao: number }> {
    const quem = [sql`conferida_em = ${hoje}::date`, sql`conferida_por = ${u.colaboradorId}::uuid`, sql`conferida_por_nome = ${nomeDoAutor(u)}`, sql`versao = versao + 1`, sql`atualizado_em = now()`];
    const [l] = linhas(
      await tx.execute(sql`
        update dados_camera_loja set ${sql.join([...campos, ...quem], sql`, `)} where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid returning versao`),
    );
    await this.vez.trilhaDe(tx, u, acao, { tipo: 'dados_camera_loja', id: loja.id, lojaId: loja.id }, detalhe);
    return { versao: Number(l.versao) };
  }

  /** "Mudar" › "Guardar": a loja inteira de uma vez. O que saiu da lista sai com o dia, e a foto dele some. */
  async mudar(u: AuthUser, unidade: string | null, d: MudarCamerasDto, agora = new Date()): Promise<{ versao: number }> {
    await this.exigirQueCuida(u);
    const novo = this.oQueVeio(d);
    const loja = await lojaDaEscrita(this.db, u, unidade, d.lojaId);
    const hoje = dataNoFusoDaLoja(agora, loja.fuso);
    for (const p of novo.placas) this.conferirODia(p.postaEm, hoje);
    return this.naVezDaLoja(u, loja, async (tx, antes) => {
      if (antes.versao !== d.versao) {
        if (resumo(antes) === resumo(novo)) return { versao: antes.versao };
        throw conflito(TEXTOS.camerasMudaram, 'MUDOU', { versao: antes.versao });
      }
      await this.conferirAsEscolhas(tx, u, loja, antes, novo);
      await this.gravarCameras(tx, u, loja, antes, novo, hoje);
      await this.gravarQuemVe(tx, u, loja, antes, novo);
      await this.gravarPlacas(tx, u, loja, antes, novo);
      return this.guardarALoja(
        tx, u, loja, hoje,
        [sql`tem_camera = ${novo.tem}`, sql`guarda_dias = ${novo.guardaDias}::int`, sql`som = ${novo.som}::boolean`, sql`aviso_documento_id = ${novo.avisoId}::uuid`],
        'dados.cameras',
        { tem: novo.tem, cameras: novo.cameras.length, quem: novo.quem.length, placas: novo.placas.length, guardaDias: novo.guardaDias, som: novo.som, aviso: !!novo.avisoId },
      );
    });
  }

  /** O corpo conferido no que não precisa do banco. Câmera em banheiro, vestiário ou provador para aqui, com o motivo; endereço e senha, também. */
  private oQueVeio(d: MudarCamerasDto): OEstado {
    if ([...d.cameras.flatMap((c) => [c.nome, c.mostra]), ...d.quem.map((q) => q.nome)].some(temEnderecoOuSenha)) recusar(TEXTOS.semEndereco, 'SEM_ENDERECO');
    const intimo = (onde: LugarIntimo | null): void => void (onde && recusar(recusaDaCamera(onde), 'LUGAR_INTIMO'));
    if (!d.tem && (d.cameras.length || d.quem.length || d.placas.length || d.guardaDias !== null || d.som !== null)) recusar(TEXTOS.lojaSemCamera, 'NAO_CABE');
    return {
      tem: d.tem, guardaDias: d.guardaDias, som: d.som, avisoId: d.tem ? d.avisoDocumentoId : null,
      cameras: d.cameras.map((c) => {
        const [nome, mostra] = [limpo(c.nome), limpo(c.mostra)];
        intimo(lugarIntimo(nome));
        const pega = oQueElaPega(mostra);
        intimo(pega.recusa);
        if (c.lugar === 'outro' && !nome) recusar(TEXTOS.nomeDoLugar, 'FALTA_O_NOME');
        return { id: c.id ?? null, lugar: c.lugar, nome, mostra, pegaPorta: c.pegaPorta || pega.pegaPorta };
      }),
      quem: d.quem.map((q) => {
        const daEquipe = q.papel === 'equipe';
        if (daEquipe !== !!q.colaboradorId || (daEquipe && limpo(q.nome))) recusar(TEXTOS.quemVeDoCadastro, 'NAO_CABE');
        return { id: q.id ?? null, papel: q.papel, nome: limpo(q.nome), colaboradorId: q.colaboradorId ?? null };
      }),
      placas: d.placas.map((p) => ({ lugar: p.lugar, postaEm: p.postaEm })),
    };
  }
  private conferirODia(dia: string, hoje: string): void {
    if (dia > hoje || dia < NUNCA_ANTES_DE) recusar(TEXTOS.diaDoAcerto, 'DIA_INVALIDO');
  }

  /** O que a pessoa escolheu tem de estar entre as opções que ela viu: o id que não é desta lista, desta loja ou desta empresa não entra. */
  private async conferirAsEscolhas(tx: Executor, u: AuthUser, loja: Loja, antes: CamerasLidas, novo: OEstado): Promise<void> {
    if (novo.cameras.some((c) => c.id && !antes.cameras.some((x) => x.id === c.id))) throw naoAchei(TEXTOS.saiuDaLista, 'SAIU_DA_LISTA');
    if (novo.quem.some((q) => q.papel !== 'equipe' && q.id && !antes.quem.some((x) => x.id === q.id && x.papel === q.papel))) throw naoAchei(TEXTOS.saiuDaLista, 'SAIU_DA_LISTA');
    const entram = novo.quem.flatMap((q) => (q.colaboradorId && !antes.quem.some((x) => x.colaboradorId === q.colaboradorId) ? [q.colaboradorId] : []));
    if (entram.length) {
      const [{ n }] = linhas(await tx.execute(sql`select count(*)::int as n from ${quemPodeVer(u, loja.id)} and c.id = any(${uuids(entram)})`));
      if (Number(n) !== entram.length) throw naoAchei(TEXTOS.pessoaForaDaLista, 'PESSOA_NAO_ENCONTRADA');
    }
    if (novo.avisoId && novo.avisoId !== antes.avisoId) {
      const vale = linhas(await tx.execute(sql`select 1 from documento_controlado d where d.id = ${novo.avisoId}::uuid and ${documentosQueValem(u.tenantId, loja.id)}`));
      if (!vale.length) throw naoAchei(TEXTOS.avisoForaDaLista, 'AVISO_NAO_ENCONTRADO');
    }
  }

  private async gravarCameras(tx: any, u: AuthUser, loja: Loja, antes: CamerasLidas, novo: OEstado, hoje: string): Promise<void> {
    const ficam = novo.cameras.filter((c) => c.id);
    const daqui = sql`tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid`;
    await tx.execute(sql`update dados_camera set saiu_em = clock_timestamp() where ${daqui} and saiu_em is null and not (id = any(${uuids(ficam.map((c) => c.id as string))}))`);
    // A foto é da câmera naquele lugar: a que saiu da lista, ou mudou de lugar, não tem mais a dela.
    const semFoto = antes.cameras.filter((x) => ficam.find((c) => c.id === x.id)?.lugar !== x.lugar).map((x) => x.id);
    await tx.execute(sql`delete from dados_anexo where tenant_id = ${u.tenantId}::uuid and camera_id = any(${uuids(semFoto)})`);
    const linha = (c: OEstado['cameras'][number]) => ({ id: c.id, lugar: c.lugar, nome: c.nome, mostra: c.mostra, pega_porta: c.pegaPorta });
    if (ficam.length) {
      await tx.execute(sql`
        update dados_camera c set lugar = x.lugar, nome = x.nome, mostra = x.mostra, pega_porta = x.pega_porta,
               virada_em = case when x.pega_porta then null when c.pega_porta then ${hoje}::date else c.virada_em end
          from jsonb_to_recordset(${JSON.stringify(ficam.map(linha))}::jsonb) as x(id uuid, lugar text, nome text, mostra text, pega_porta boolean)
         where c.id = x.id and c.tenant_id = ${u.tenantId}::uuid and c.unidade_id = ${loja.id}::uuid`);
    }
    const entram = novo.cameras.filter((c) => !c.id);
    if (entram.length) {
      await tx.execute(sql`
        insert into dados_camera (tenant_id, unidade_id, lugar, nome, mostra, pega_porta)
        select ${u.tenantId}::uuid, ${loja.id}::uuid, x.lugar, x.nome, x.mostra, x.pega_porta
          from jsonb_to_recordset(${JSON.stringify(entram.map(linha))}::jsonb) as x(lugar text, nome text, mostra text, pega_porta boolean)`);
    }
  }

  private async gravarQuemVe(tx: any, u: AuthUser, loja: Loja, antes: CamerasLidas, novo: OEstado): Promise<void> {
    // Quem trabalha aqui é achado pela pessoa; os outros, pela linha.
    const eraEsta = (q: OEstado['quem'][number]) => antes.quem.find((x) => (q.colaboradorId ? x.colaboradorId === q.colaboradorId : x.id === q.id));
    const ficam = novo.quem.flatMap((q) => {
      const era = eraEsta(q);
      return era ? [{ id: era.id, nome: q.papel === 'equipe' ? null : q.nome }] : [];
    });
    await tx.execute(sql`
      update dados_camera_quem set saiu_em = clock_timestamp()
       where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and saiu_em is null and not (id = any(${uuids(ficam.map((q) => q.id))}))`);
    if (ficam.length) {
      await tx.execute(sql`
        update dados_camera_quem q set nome = x.nome from jsonb_to_recordset(${JSON.stringify(ficam)}::jsonb) as x(id uuid, nome text)
         where q.id = x.id and q.tenant_id = ${u.tenantId}::uuid and q.nome is distinct from x.nome`);
    }
    const entram = novo.quem.filter((q) => !eraEsta(q)).map((q) => ({ papel: q.papel, nome: q.nome, colaborador_id: q.colaboradorId }));
    if (entram.length) {
      await tx.execute(sql`
        insert into dados_camera_quem (tenant_id, unidade_id, papel, nome, colaborador_id)
        select ${u.tenantId}::uuid, ${loja.id}::uuid, x.papel, x.nome, x.colaborador_id
          from jsonb_to_recordset(${JSON.stringify(entram)}::jsonb) as x(papel text, nome text, colaborador_id uuid)`);
    }
  }

  private async gravarPlacas(tx: any, u: AuthUser, loja: Loja, antes: CamerasLidas, novo: OEstado): Promise<void> {
    const saem = antes.placas.filter((x) => !novo.placas.some((p) => p.lugar === x.lugar)).map((x) => x.id);
    if (saem.length) {
      await tx.execute(sql`update dados_camera_placa set saiu_em = clock_timestamp() where tenant_id = ${u.tenantId}::uuid and id = any(${uuids(saem)})`);
      await tx.execute(sql`delete from dados_anexo where tenant_id = ${u.tenantId}::uuid and placa_id = any(${uuids(saem)})`);
    }
    for (const p of novo.placas) await this.porAPlaca(tx, u, loja, antes, p.lugar, p.postaEm);
  }
  /** Uma placa por lugar: a que já está lá só troca o dia. */
  private async porAPlaca(tx: any, u: AuthUser, loja: Loja, antes: CamerasLidas, lugar: LugarDaPlaca, dia: string): Promise<{ id: string; mudou: boolean }> {
    const tem = antes.placas.find((x) => x.lugar === lugar);
    if (tem) {
      if (tem.postaEm !== dia) await tx.execute(sql`update dados_camera_placa set posta_em = ${dia}::date where id = ${tem.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      return { id: tem.id, mudou: tem.postaEm !== dia };
    }
    const [l] = linhas(
      await tx.execute(sql`
        insert into dados_camera_placa (tenant_id, unidade_id, lugar, posta_em) values (${u.tenantId}::uuid, ${loja.id}::uuid, ${lugar}, ${dia}::date) returning id::text as id`),
    );
    return { id: l.id, mudou: true };
  }

  /**
   * "Já virei", "Já tirei", "Já mudei", "Já desliguei" e "Já pus". A condição é o acerto ainda faltar: quem toca de novo, ou depois de outra pessoa,
   * recebe a loja como está, e a foto que veio junto é guardada do mesmo jeito.
   */
  async acertar(u: AuthUser, unidade: string | null, d: AcertarCameraDto, enviado?: { buffer?: Buffer }, agora = new Date()): Promise<{ versao: number; meses: number }> {
    const ajustes = await this.exigirQueCuida(u);
    const tiraFoto = d.tipo === 'virei' || d.tipo === 'placa';
    if ((enviado && !tiraFoto) || (d.dias !== undefined) !== (d.tipo === 'gravador')) recusar(TEXTOS.acertoNaoCabe, 'NAO_CABE');
    const alvoCerto = d.tipo === 'placa' ? LUGARES_DA_PLACA.includes(d.alvo as LugarDaPlaca) : d.tipo === 'virei' || d.tipo === 'acesso' ? UUID.test(d.alvo ?? '') : d.alvo === undefined;
    if (!alvoCerto) recusar('alvo: a câmera, a pessoa ou o lugar da placa.', 'CORPO_INVALIDO');
    const loja = await lojaDaEscrita(this.db, u, unidade, d.lojaId);
    const hoje = dataNoFusoDaLoja(agora, loja.fuso);
    this.conferirODia(d.feitoEm, hoje);
    const foto = this.aFoto(enviado);
    return this.naVezDaLoja(u, loja, async (tx, antes) => {
      if (antes.tem !== true) throw conflito(TEXTOS.respondaAntes, 'RESPONDA_ANTES');
      const f = await this.fazer(tx, u, loja, antes, d, ajustes.guardaImagemDias);
      if (foto && f.foto) await this.guardarAFoto(tx, u, f.foto, foto);
      const { versao } = f.mudou
        ? await this.guardarALoja(tx, u, loja, hoje, f.campos ?? [], 'dados.camera_acertou', { acerto: d.tipo, dia: d.feitoEm, comFoto: !!foto })
        : { versao: antes.versao };
      return { versao, meses: ajustes.perguntarMeses };
    });
  }

  private async fazer(
    tx: any, u: AuthUser, loja: Loja, antes: CamerasLidas, d: AcertarCameraDto, combinado: number,
  ): Promise<{ mudou: boolean; campos?: SQL[]; foto?: { coluna: 'camera_id' | 'placa_id'; id: string } }> {
    switch (d.tipo) {
      case 'virei': {
        const cam = antes.cameras.find((c) => c.id === d.alvo);
        if (!cam) throw naoAchei(TEXTOS.saiuDaLista, 'SAIU_DA_LISTA');
        if (cam.pegaPorta) {
          // Virada, ela pega outra coisa: o texto que falava daquela porta sai.
          await tx.execute(sql`
            update dados_camera set pega_porta = false, virada_em = ${d.feitoEm}::date, mostra = ${lugarIntimo(cam.mostra) ? null : cam.mostra} where id = ${cam.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        }
        return { mudou: cam.pegaPorta, foto: { coluna: 'camera_id', id: cam.id } };
      }
      case 'acesso': {
        const q = antes.quem.find((x) => x.id === d.alvo);
        if (!q) {
          const [era] = linhas(await tx.execute(sql`select 1 from dados_camera_quem where id = ${d.alvo}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid`));
          if (!era) throw naoAchei(TEXTOS.saiuDaLista, 'SAIU_DA_LISTA');
          return { mudou: false };
        }
        if (q.papel !== 'instalou' && !q.saiu) throw conflito(TEXTOS.acertoNaoCabe, 'NAO_CABE');
        await tx.execute(sql`update dados_camera_quem set saiu_em = clock_timestamp() where id = ${q.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        return { mudou: true };
      }
      case 'gravador':
        // O número é o que a pessoa viu no botão: se o combinado mudou no meio, ela ajustou o gravador para outro.
        if (d.dias !== combinado) throw conflito(TEXTOS.combinadoMudou, 'MUDOU');
        if (antes.guardaDias === null) throw conflito(TEXTOS.acertoNaoCabe, 'NAO_CABE');
        return antes.guardaDias > combinado ? { mudou: true, campos: [sql`guarda_dias = ${combinado}::int`] } : { mudou: false };
      case 'som':
        if (antes.som === null) throw conflito(TEXTOS.acertoNaoCabe, 'NAO_CABE');
        return antes.som ? { mudou: true, campos: [sql`som = false`] } : { mudou: false };
      default: {
        const p = await this.porAPlaca(tx, u, loja, antes, d.alvo as LugarDaPlaca, d.feitoEm);
        return { mudou: p.mudou, foto: { coluna: 'placa_id', id: p.id } };
      }
    }
  }

  /** O tipo sai dos bytes, nunca do nome (V127), e só foto entra. Cifrada aqui: a linha da loja não espera pela conta. */
  private aFoto(enviado?: { buffer?: Buffer }): Cifrado | null {
    if (!enviado) return null;
    const bytes = enviado.buffer ?? Buffer.alloc(0);
    const mime = tipoPelosBytes(bytes);
    if (!mime || mime === 'application/pdf') return recusar(TEXTOS.fotoDaCamera, 'ARQUIVO_INVALIDO');
    return cifrarArquivo(bytes, mime);
  }
  /** Vale só a última foto. A mesma, mandada de novo, fica como está. */
  private async guardarAFoto(tx: any, u: AuthUser, de: { coluna: 'camera_id' | 'placa_id'; id: string }, a: Cifrado): Promise<void> {
    const coluna = sql.raw(de.coluna);
    const [ja] = linhas(await tx.execute(sql`select sha256 from dados_anexo where tenant_id = ${u.tenantId}::uuid and ${coluna} = ${de.id}::uuid`));
    if (ja?.sha256 === a.sha256) return;
    await tx.execute(sql`delete from dados_anexo where tenant_id = ${u.tenantId}::uuid and ${coluna} = ${de.id}::uuid`);
    await tx.execute(sql`
      insert into dados_anexo (tenant_id, ${coluna}, tipo, conteudo, mime, bytes, sha256, criado_por, criado_por_nome)
      values (${u.tenantId}::uuid, ${de.id}::uuid, ${de.coluna === 'camera_id' ? 'camera' : 'placa'}, ${a.conteudo}, ${a.mime}, ${a.bytes}, ${a.sha256}, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)})`);
  }

  /** "Está tudo certo": ninguém mexeu em nada, e a loja continua como combinado. */
  async conferi(u: AuthUser, unidade: string | null, d: ConferiCamerasDto, agora = new Date()): Promise<{ versao: number; meses: number }> {
    const ajustes = await this.exigirQueCuida(u);
    const loja = await lojaDaEscrita(this.db, u, unidade, d.lojaId);
    const hoje = dataNoFusoDaLoja(agora, loja.fuso);
    return this.naVezDaLoja(u, loja, async (tx, antes) => {
      const meses = ajustes.perguntarMeses;
      if (antes.versao !== d.versao) {
        // O mesmo toque de novo: a última mudança é a desta pessoa, de hoje.
        if (antes.versao === d.versao + 1 && antes.conferidaEm === hoje && antes.quemConferiu?.id === u.colaboradorId) return { versao: antes.versao, meses };
        throw conflito(TEXTOS.camerasMudaram, 'MUDOU', { versao: antes.versao });
      }
      if (antes.tem === null) throw conflito(TEXTOS.respondaAntes, 'RESPONDA_ANTES');
      if (paraAcertar(antes, ajustes.guardaImagemDias).length) throw conflito(TEXTOS.faltaAcertar, 'FALTA_ACERTAR');
      return { ...(await this.guardarALoja(tx, u, loja, hoje, [], 'dados.camera_conferiu', {})), meses };
    });
  }
}
