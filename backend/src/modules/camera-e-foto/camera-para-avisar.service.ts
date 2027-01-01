import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { caixaConferidoDisponivel } from '../../common/caixa-conferido';
import { somarDias } from '../../common/data';
import { LeiturasParaAvisar } from '../../common/leituras-para-avisar';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import type { AreaQueAvisa, AvisoPeloMister, AvisosDaEmpresa, BotaoDoAviso } from '../../common/pelo-mister';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semOsDados } from '../compras-prontas/compras-prontas.comum';
import { lerAjustes } from '../dados-da-loja/os-ajustes';
import { avisoDoCaixa } from './caixa-na-conversa';
import { lerCasos } from './caixa.leitura';
import { casoSemRecorte } from './caixa.service';
import { ONDE_FICA_O_CAIXA, ONDE_FICAM_AS_FOTOS, ROTA_DAS_FOTOS, ROTA_DO_CAIXA } from './camera.nomes';
import {
  aCamera, avisoDaCamera, avisoDasCameras, avisoSemGravar, JA_VI, JUNTAS, prontoDaCamera, SEM_RESPOSTA_DA_CAMERA, SEM_RESPOSTA_SEM_GRAVAR, VER_AS_CAMERAS,
} from './cameras-na-conversa';
import { CamerasDoFarolService, type AsCamerasNaTela, type ParadaDaCamera } from './cameras-do-farol.service';
import { asSemanas, brs, caiHa, diaDaSemana, faltaNa, minha } from './contas-das-fotos';
import { DIAS_ACOMPANHANDO, situacaoDoCaso } from './contas-do-caixa';
import { lerAjuste, linhas, listaPg, RelogioDaPeca, type LojaVista } from './foto.comum';
import { avisoDaCerta, avisoDaOutra, avisoDaSemana, doTexto, prontoDaCerta, prontoDaOutra } from './fotos-na-conversa';
import { lerCertas, lerFotos, naHoraDela, proximosTurnos, ultimosRecados, type FotoCerta, type FotoLida, type LojaNaFoto } from './fotos.leitura';
import { oQuePede, osQueFaltam, vezesDeCadaPonto } from './fotos.service';
import { aPartirDeQuantas } from './quem-recebe-as-fotos';

// O QUE A CONFERÊNCIA TEM A AVISAR (OL4) — só lê, e não conhece o Mister.
//
//  • `foto_certa`: o mesmo ponto faltou em tantas fotos desde a última vez em que a certa foi mandada. `foto_outra`: a última foto não serviu.
//    `foto_semana`: na segunda, a conta da semana. `caixa_fora_do_comum`: um turno que o presidente ainda não olhou. `camera_sem_imagem`: uma câmera parou,
//    ou tem imagem e não grava, pelo que o Farol viu, com ou sem a conferência do caixa ligada.
//  • Mandada a certa, chegada a outra foto, olhado o caso, pedida a manutenção ou de volta a imagem, o aviso some daqui e fecha calado.
//  • Com o Farol sem responder, ou sem ver a câmera, não se sabe se ela voltou: o aviso aberto fica, e nenhum novo abre.
//  • Quem tirou a foto e quem estava no caixa não são lidos por nenhuma consulta daqui.

/** O que já passou não vira aviso agora: a loja que liga a peça hoje não recebe o mês inteiro. */
const DIAS = { certa: 7, outra: 1, caixa: 3 } as const;
const NOVE_HORAS = '09:00';
/** O Farol espera até 12 segundos por loja: lidas de poucas em poucas, uma rede grande não segura a volta dos avisos. */
const LOJAS_JUNTAS = 4;

type DaLoja = LojaVista & { tenantId: string; sozinha: boolean };
type Loja = LojaNaFoto & { sozinha: boolean };
const verAsFotos: BotaoDoAviso = { titulo: 'Ver as fotos', rota: ROTA_DAS_FOTOS, diz: `Está em ${ONDE_FICAM_AS_FOTOS}.` };
const ddmm = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const comALoja = (nome: string, l: Loja): string => `${doTexto(nome)}${l.sozinha ? '' : `, ${doTexto(l.nome, 40)}`}`;

@Injectable()
export class CameraParaAvisarService implements AreaQueAvisa {
  private readonly log = new Logger('CameraEFoto');
  private readonly leituras = new LeiturasParaAvisar<readonly DaLoja[]>(
    (t, lojas) => this.daEmpresa(t, lojas),
    (e) => this.log.warn(`avisos da conferência: não li uma empresa nesta volta (${semOsDados(e)})`),
  );

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly cameras: CamerasDoFarolService,
  ) {}

  async ler(empresas: readonly string[] | null, agora: Date): Promise<{ empresas: AvisosDaEmpresa[]; naoLidas: string[] } | null> {
    if (!padraoPorFotoDisponivel() && !caixaConferidoDisponivel()) return null;
    return this.leituras.ler(porEmpresa(await this.lojas(empresas)), !empresas, agora);
  }
  async reler(tenantId: string, agora: Date): Promise<AvisosDaEmpresa | null> {
    return this.leituras.reler(tenantId, porEmpresa(await this.lojas([tenantId])).get(tenantId) ?? [], agora);
  }

  private async daEmpresa(tenantId: string, vistas: readonly DaLoja[]): Promise<AvisoPeloMister[]> {
    if (!vistas.length) return [];
    const agora = this.relogio.agora();
    const lojas: Loja[] = naHoraDela(vistas, agora).map((l, i) => ({ ...l, sozinha: vistas[i].sozinha }));
    const doCaixa = caixaConferidoDisponivel() ? [...(await this.doCaixa(tenantId, lojas)), ...(await this.dasCameras(tenantId, lojas, agora))] : [];
    return [...(padraoPorFotoDisponivel() ? await this.dasFotos(tenantId, lojas, agora) : []), ...doCaixa];
  }

  // ─── As fotos ──────────────────────────────────────────────────────────────

  private async dasFotos(tenantId: string, lojas: readonly Loja[], agora: number): Promise<AvisoPeloMister[]> {
    const ids = lojas.map((l) => l.id);
    const certas = await lerCertas(this.db, tenantId, ids);
    if (!certas.length) return [];
    const fotos = await lerFotos(this.db, tenantId, lojas);
    const recados = await ultimosRecados(this.db, tenantId, ids);
    const turnos = await proximosTurnos(this.db, tenantId, lojas, agora);
    const aPartirDe = await aPartirDeQuantas(this.db, tenantId);
    const daLoja = (id: string): Loja => lojas.find((l) => l.id === id)!;
    const diferentes = certas.flatMap((c) => {
      const a = daCerta(c, daLoja(c.lojaId), fotos.filter((f) => f.tarefaId === c.tarefaId), recados, turnos.has(c.lojaId), aPartirDe);
      return a ? [a] : [];
    });
    const outras = oQuePede(fotos, certas, recados, lojas).flatMap((p): AvisoPeloMister[] => {
      const [loja, foto] = [daLoja(p.lojaId), fotos.find((f) => f.id === p.id)];
      if (p.faz !== 'outra' || !foto || foto.dia < somarDias(loja.hoje, -DIAS.outra)) return [];
      const nome = comALoja(foto.nome, loja);
      return [{
        tipo: 'foto_outra', marco: `outra:${foto.id}`, lojaId: loja.id, ...avisoDaOutra(nome, p.texto), semResposta: 'nenhuma outra foto é pedida', podeAbrir: true, aQualquerHora: false, fuso: loja.fuso ?? '',
        botoes: [{ titulo: 'Pedir outra', faz: { acao: 'foto_outra_pedir', pronto: prontoDaOutra(p, nome) } }, verAsFotos],
      }];
    });
    return [...diferentes, ...outras, ...lojas.flatMap((l) => daSemana(l, fotos.filter((f) => f.lojaId === l.id), agora))];
  }

  // ─── O caixa ───────────────────────────────────────────────────────────────

  private async doCaixa(tenantId: string, lojas: readonly Loja[]): Promise<AvisoPeloMister[]> {
    if (!(await lerAjuste(this.db, tenantId)).caixaLigado) return [];
    const desde = somarDias(lojas.reduce((a, l) => (l.hoje < a ? l.hoje : a), lojas[0].hoje), -DIAS.caixa);
    // Os de antes entram na leitura só para marcar o caixa que voltou.
    const todos = await lerCasos(this.db, tenantId, sql`k.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and k.dia >= ${somarDias(desde, -DIAS_ACOMPANHANDO)}::date`);
    return todos.flatMap((c): AvisoPeloMister[] => {
      const loja = lojas.find((l) => l.id === c.lojaId)!;
      if (situacaoDoCaso(c, loja.hoje) !== 'olhar' || c.dia < somarDias(loja.hoje, -DIAS.caixa)) return [];
      return [{
        tipo: 'caixa_fora_do_comum', marco: `caixa:${c.id}`, lojaId: loja.id, ...avisoDoCaixa(casoSemRecorte(c, loja, todos), !loja.sozinha), semResposta: 'o caso continua por olhar, e ninguém mais fica sabendo', podeAbrir: true,
        aQualquerHora: false, fuso: loja.fuso ?? '', botoes: [{ titulo: 'Ver no Regem', rota: ROTA_DO_CAIXA, diz: `Está em ${ONDE_FICA_O_CAIXA}.` }],
      }];
    });
  }

  // ─── As câmeras ────────────────────────────────────────────────────────────

  /** Lidas como o gerente as vê, mesmo quando só o presidente recebe: nada daqui diz qual câmera vê o caixa. */
  private async dasCameras(tenantId: string, lojas: readonly Loja[], agora: number): Promise<AvisoPeloMister[]> {
    const soPresidente = !(await lerAjustes(this.db, tenantId)).gerenteCameras;
    const saida: AvisoPeloMister[] = [];
    for (let i = 0; i < lojas.length; i += LOJAS_JUNTAS) {
      const lidas = await Promise.all(lojas.slice(i, i + LOJAS_JUNTAS).map(async (l) => ({ l, ...(await this.cameras.comAsParadas(tenantId, l, false, agora)) })));
      saida.push(...lidas.flatMap(({ l, tela, paradas }) => [...dasParadas(l, tela, paradas, soPresidente), ...dasSemGravar(l, tela, soPresidente)]));
    }
    return saida;
  }

  /** As lojas vivas com uma foto certa valendo, com um caso do caixa que ninguém explicou, ou ligadas ao Farol. A ligação certa quem confere é a leitura. */
  private async lojas(empresas: readonly string[] | null): Promise<DaLoja[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select u.tenant_id::text as "tenantId", u.id::text as id, u.nome, u.timezone as fuso, (select count(*) from unidade x where x.tenant_id = u.tenant_id and x.deleted_at is null) = 1 as sozinha
          from unidade u join empresa e on e.id = u.tenant_id and e.deleted_at is null
         where u.deleted_at is null ${empresas ? sql`and u.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
           and (exists (select 1 from foto_certa c where c.tenant_id = u.tenant_id and c.unidade_id = u.id and c.saiu_em is null)
                or exists (select 1 from caixa_caso k where k.tenant_id = u.tenant_id and k.unidade_id = u.id and k.fechado_em is null and k.sessao_id is not null)
                ${caixaConferidoDisponivel() ? sql`or exists (select 1 from integracao_token_loja t where t.cliente = 'farol' and t.tenant_id = u.tenant_id and (t.unidade_id is null or t.unidade_id = u.id) and t.revogado_em is null)` : sql``})
         order by u.tenant_id, u.nome, u.id`),
    );
    return lidas.map((l) => ({ tenantId: l.tenantId, id: l.id, nome: String(l.nome ?? ''), fuso: l.fuso ?? null, sozinha: l.sozinha === true }));
  }
}

function porEmpresa(lojas: readonly DaLoja[]): Map<string, DaLoja[]> {
  const m = new Map<string, DaLoja[]>();
  for (const l of lojas) m.set(l.tenantId, [...(m.get(l.tenantId) ?? []), l]);
  return m;
}

/**
 * Um aviso por câmera parada, com o pedido de manutenção; as que pararam juntas são um aviso só, porque quase nunca é a câmera. A parada que já tem
 * pedido não avisa. O sufixo do marco separa o aviso de quando só o presidente cuida das câmeras: o que o gerente tinha aberto fecha.
 */
function dasParadas(loja: Loja, tela: AsCamerasNaTela, paradas: readonly ParadaDaCamera[], soPresidente: boolean): AvisoPeloMister[] {
  const so = soPresidente ? ':p' : '';
  const nomeDaLoja = loja.sozinha ? null : doTexto(loja.nome, 40);
  const base = { tipo: 'camera_sem_imagem', lojaId: loja.id, semResposta: SEM_RESPOSTA_DA_CAMERA, aQualquerHora: false, fuso: loja.fuso ?? '', ...(soPresidente ? { soPresidente: true as const } : {}) };
  const jaVi: BotaoDoAviso = { titulo: 'Já vi', responde: JA_VI };
  const naMesmaHora = new Map<number, ParadaDaCamera[]>();
  for (const p of paradas) if (p.em !== null) naMesmaHora.set(p.em, [...(naMesmaHora.get(p.em) ?? []), p]);
  const juntas = [...naMesmaHora].filter(([, l]) => l.length >= JUNTAS);
  const emGrupo = new Set(juntas.flatMap(([, l]) => l));
  const aDela = (p: ParadaDaCamera) => tela.cameras.find((c) => c.id === p.cameraId)!;
  return [
    ...juntas.filter(([, l]) => !l.some((p) => p.pedida)).map(([em, l]): AvisoPeloMister => ({
      ...base, marco: `cameras:${loja.id}:${em}${so}`, ...avisoDasCameras(l.map(aDela), nomeDaLoja), podeAbrir: l.filter((p) => p.vista).length >= JUNTAS, botoes: [VER_AS_CAMERAS, jaVi],
    })),
    ...paradas.filter((p) => !emGrupo.has(p) && !p.pedida).map((p): AvisoPeloMister => {
      const [c, marco] = [aDela(p), `camera:${p.pedidoId}${so}`];
      // Sem ver a câmera, não há pedido a oferecer: este só mantém aberto o que já foi dito.
      if (!p.vista || !c.manutencao) return { ...base, marco, ...avisoDaCamera(c, nomeDaLoja), podeAbrir: false, botoes: [VER_AS_CAMERAS, jaVi] };
      return { ...base, marco, ...avisoDaCamera(c, nomeDaLoja), podeAbrir: true, botoes: [{ titulo: 'Pedir a manutenção', faz: { acao: 'camera_manutencao', pronto: prontoDaCamera(loja.id, c, `${aCamera(c.nome)}${nomeDaLoja ? `, ${nomeDaLoja}` : ''}`) } }, jaVi] };
    }),
  ];
}

/**
 * A que tem imagem e não grava: uma com o pedido de manutenção, várias num aviso só. O marco é o do episódio; com o Farol sem responder, o que já foi
 * dito fica, e nada novo abre.
 */
function dasSemGravar(loja: Loja, tela: AsCamerasNaTela, soPresidente: boolean): AvisoPeloMister[] {
  const so = soPresidente ? ':p' : '';
  const nomeDaLoja = loja.sozinha ? null : doTexto(loja.nome, 40);
  const delas = tela.cameras.filter((c) => c.situacao === 'nao_grava' && c.manutencao && !c.manutencao.pedida);
  if (!delas.length) return [];
  const base = {
    tipo: 'camera_sem_imagem', lojaId: loja.id, semResposta: SEM_RESPOSTA_SEM_GRAVAR, aQualquerHora: false, fuso: loja.fuso ?? '', podeAbrir: tela.farol === 'pronto',
    ...(soPresidente ? { soPresidente: true as const } : {}),
  };
  const jaVi: BotaoDoAviso = { titulo: 'Já vi', responde: JA_VI };
  if (delas.length >= JUNTAS) return [{ ...base, marco: `gravam:${loja.id}:${delas.map((c) => c.manutencao!.id.slice(0, 8)).sort().join('.')}${so}`, ...avisoSemGravar(delas, nomeDaLoja), botoes: [VER_AS_CAMERAS, jaVi] }];
  return delas.map((c): AvisoPeloMister => ({
    ...base, marco: `grava:${c.manutencao!.id}${so}`, ...avisoSemGravar([c], nomeDaLoja),
    botoes: [{ titulo: 'Pedir a manutenção', faz: { acao: 'camera_manutencao', pronto: prontoDaCamera(loja.id, c, `${aCamera(c.nome)}${nomeDaLoja ? `, ${nomeDaLoja}` : ''}`) } }, VER_AS_CAMERAS, jaVi],
  }));
}

function daCerta(c: FotoCerta, loja: Loja, dela: readonly FotoLida[], recados: ReadonlyMap<string, number>, temTurno: boolean, aPartirDe: number): AvisoPeloMister | null {
  const vezes = vezesDeCadaPonto(c, dela, recados);
  const faltam = osQueFaltam(vezes);
  if (!faltam.length || vezes[faltam[0]] < aPartirDe) return null;
  const desde = recados.get(c.tarefaId) ?? 0;
  const diferentes = dela.filter((f) => f.situacao === 'diferente' && f.em > desde && faltaNa(f).some((p) => c.pontos.includes(p)));
  const ultima = diferentes.reduce((a, b) => (b.em > a.em ? b : a));
  if (ultima.dia < somarDias(loja.hoje, -DIAS.certa)) return null;
  const nome = comALoja(c.nome, loja);
  const { titulo, detalhe } = avisoDaCerta(nome, faltam.map((i) => ({ ponto: c.pontos[i], vezes: vezes[i] })), diferentes.length, `${brs(ultima.dia, loja.hoje)}, às ${loja.relogio.hora(ultima.em)}`, temTurno);
  return {
    tipo: 'foto_certa', marco: `certa:${c.id}:${desde}`, lojaId: loja.id, titulo, detalhe, semResposta: 'a foto certa não é mandada, e a conta continua', podeAbrir: true, aQualquerHora: false, fuso: loja.fuso ?? '',
    botoes: [{ titulo: 'Mandar a certa', faz: { acao: 'foto_certa_mandar', pronto: prontoDaCerta(c, nome, faltam, temTurno ? 'turno' : 'agora', null, desde) } }, verAsFotos],
  };
}

/** Uma vez, na segunda: de segunda a domingo, contra a semana de antes. */
function daSemana(loja: Loja, fotos: readonly FotoLida[], agora: number): AvisoPeloMister[] {
  if (diaDaSemana(loja.hoje) !== 'segunda' || loja.relogio.hora(agora) < NOVE_HORAS) return [];
  const [de, ate] = [somarDias(loja.hoje, -7), somarDias(loja.hoje, -1)];
  const semanas = asSemanas(fotos, ate);
  const a = avisoDaSemana(semanas, caiHa(semanas), oQueMaisFalta(fotos.filter((f) => f.dia >= de && f.dia <= ate)), ddmm(de), ddmm(ate), loja.sozinha ? null : doTexto(loja.nome, 40));
  return a
    ? [{ tipo: 'foto_semana', marco: `semana:${loja.id}:${loja.hoje}`, lojaId: loja.id, ...a, semResposta: 'nada muda: é só para você saber', podeAbrir: true, aQualquerHora: false, fuso: loja.fuso ?? '', botoes: [verAsFotos] }]
    : [];
}
/** "Frango grelhado: o molho por cima (4 vezes)". O empate sai pelo nome, para a frase não mudar de uma leitura para a outra. */
function oQueMaisFalta(fotos: readonly FotoLida[]): string | null {
  const vezes = new Map<string, number>();
  for (const f of fotos) if (f.situacao === 'diferente') for (const p of faltaNa(f)) vezes.set(`${doTexto(f.nome)}: ${doTexto(minha(p), 120)}`, (vezes.get(`${doTexto(f.nome)}: ${doTexto(minha(p), 120)}`) ?? 0) + 1);
  const [mais] = [...vezes].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return mais ? `${mais[0]} (${mais[1] === 1 ? '1 vez' : `${mais[1]} vezes`})` : null;
}
