import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { MidiaService } from '../midia/midia.service';
import { faltaNa, frase, type TipoDaFoto } from './contas-das-fotos';
import { derivarAsCertas } from './derivar-as-certas';
import type { CopiarDto, EstaCertoDto, FotoCertaDto, MandarACertaDto } from './dto/fotos.dto';
import {
  aLojaDaGravacao, anotarFoto, conflito, exigirFotos, exigirQueGrave, fotoDaEmpresa, instante, linhas, naoAchei, naVez, pedidoUsado, recusar, RelogioDaPeca, type Executor, type LojaVista,
} from './foto.comum';
import { certaNaTela, FotosService, quandoSai, type CertaNaTela } from './fotos.service';
import { lerCertas, MINUTOS_ANTES_DO_TURNO, naHoraDela, proximosTurnos, type FotoCerta } from './fotos.leitura';
import { foiPedida, tituloIgual, valeParaATarefa } from './marcas-da-tarefa';
import { falaDePessoa, lerPontos, letras, LETRAS_DO_NOME, umaLinha } from './ponto-da-foto';
import { RecadosDaFotoService } from './recados-da-foto.service';

const CERTA_SUMIU = () => naoAchei('Esta foto certa não vale mais. Atualize a tela.', 'FOTO_CERTA_NAO_ENCONTRADA');
/** Uma foto de celular, reduzida pela tela, fica bem abaixo disto. */
const MAIOR_FOTO = 8 * 1024 * 1024;

export interface CertaGuardada {
  feito: string;
  certa: CertaNaTela;
  repetido?: boolean;
}

/** O que a pessoa escreveu, limpo, ou a recusa com o que arrumar e em que campo. Antes de qualquer gravação. */
export function conferirOTexto(nomeBruto: unknown, pontosBrutos: readonly unknown[]): { nome: string; pontos: string[] } {
  const nome = umaLinha(nomeBruto);
  if (!nome) recusar('Diga o que é a foto.', 'SEM_NOME', 400, { campo: 'nome' });
  if (letras(nome) > LETRAS_DO_NOME) recusar(`O nome passou de ${LETRAS_DO_NOME} letras. Escreva mais curto.`, 'NOME_COMPRIDO', 400, { campo: 'nome' });
  if (falaDePessoa(nome)) recusar('O nome fala de uma pessoa. Escreva o que é a comida ou o lugar.', 'NOME_DE_PESSOA', 400, { campo: 'nome' });
  const lidos = lerPontos(pontosBrutos);
  if ('recusa' in lidos) return recusar(lidos.recusa.motivo, lidos.recusa.codigo, 400, { campo: 'ponto', qual: lidos.recusa.qual });
  return { nome, pontos: lidos.pontos };
}

/**
 * A FOTO CERTA da casa (OL-9): o gerente na loja dele, o presidente em todas. Cada mudança é uma versão nova, e a foto de ontem continua comparada com
 * a certa de ontem. O mesmo prato em duas lojas são duas fotos certas.
 */
@Injectable()
export class FotoCertaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly fotos: FotosService,
    private readonly recados: RecadosDaFotoService,
    private readonly midia: MidiaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Guarda a primeira, ou troca a que vale. */
  async guardar(u: AuthUser, unidade: string | null, d: FotoCertaDto): Promise<CertaGuardada> {
    exigirFotos();
    exigirQueGrave(u);
    const { nome, pontos } = conferirOTexto(d.nome, d.pontos);
    const url = fotoDaEmpresa(d.fotoRef, u.tenantId)!;
    return naVez(this.db, 'foto', u.tenantId, async (tx) => {
      const loja = await aLojaDaGravacao(tx, u, unidade, d.lojaId);
      return this.gravar(tx, u, loja, { pedido: d.id, daTarefa: d.tarefaId, nome, tipo: d.tipo, url, pontos, versao: d.versao });
    });
  }

  /** "Copiar para outra loja": a mesma foto e os mesmos pontos, numa tarefa de lá. Dali em diante, cada loja muda a sua. */
  async copiar(u: AuthUser, unidade: string | null, id: string, d: CopiarDto): Promise<CertaGuardada> {
    exigirFotos();
    exigirQueGrave(u);
    return naVez(this.db, 'foto', u.tenantId, async (tx) => {
      const { certa } = await this.aQueVale(tx, u, unidade, d.lojaId, id);
      if (d.paraLojaId.toLowerCase() === certa.lojaId) recusar('Escolha outra loja.', 'MESMA_LOJA');
      const para = await aLojaDaGravacao(tx, u, unidade, d.paraLojaId.toLowerCase());
      return this.gravar(tx, u, para, { pedido: d.id, daTarefa: d.paraTarefaId, nome: certa.nome, tipo: certa.tipo, url: certa.url, pontos: certa.pontos, versao: d.versao });
    });
  }

  /** "Parar de conferir": as próximas fotos da tarefa não são mais comparadas. As que já foram continuam na lista. */
  async tirar(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<{ feito: string; repetido?: boolean }> {
    exigirFotos();
    exigirQueGrave(u);
    return naVez(this.db, 'foto', u.tenantId, async (tx) => {
      const loja = await aLojaDaGravacao(tx, u, unidade, lojaId);
      const [certa] = await lerCertas(tx, u.tenantId, [loja.id], { id });
      if (!certa) throw CERTA_SUMIU();
      const [vale] = await lerCertas(tx, u.tenantId, [loja.id], { tarefaId: certa.tarefaId });
      if (!vale) return { feito: 'Esta tarefa já não é conferida.', repetido: true };
      if (vale.id !== certa.id) throw this.mudou(vale, loja);
      await tx.execute(sql`update foto_certa set saiu_em = ${instante(this.relogio.agora())}, compara = false, recusa_repetida = false where id = ${certa.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotarFoto(this.auditoria, tx, u, 'certa_tirada', { nome: certa.nome, tarefa: certa.tarefa }, { unidadeId: loja.id, tipo: 'foto_certa', id: certa.id });
      return { feito: `Parei de conferir "${certa.nome}".` };
    });
  }

  /** "Mandar a certa": ela aparece na tela da cozinha, com o que faltava. Não diz de quem eram as fotos, nem quantas. */
  async mandar(u: AuthUser, unidade: string | null, id: string, d: MandarACertaDto): Promise<{ feito: string; repetido?: boolean }> {
    exigirFotos();
    exigirQueGrave(u);
    const r = await naVez(this.db, 'foto', u.tenantId, async (tx) => {
      const { certa, loja } = await this.aQueVale(tx, u, unidade, d.lojaId, id);
      const [naLoja] = naHoraDela([loja], this.relogio.agora());
      const quais = [...new Set(d.pontos)].sort((a, b) => a - b);
      if (quais.some((i) => i >= certa.pontos.length)) throw this.mudou(certa, loja);
      const faltam = quais.map((i) => certa.pontos[i]);
      const [ja] = linhas(await tx.execute(sql`select foto_certa_id::text as certa, faltam, quando, tenant_id::text as empresa from foto_recado where id = ${d.id}::uuid`));
      if (ja) {
        if (ja.empresa !== u.tenantId || ja.certa !== certa.id || ja.quando !== d.quando || JSON.stringify(ja.faltam) !== JSON.stringify(faltam)) throw pedidoUsado();
        return { feito: 'A foto certa já foi mandada para a cozinha.', repetido: true };
      }
      let saiEm = this.relogio.agora();
      if (d.quando === 'turno') {
        const turno = (await proximosTurnos(tx, u.tenantId, [naLoja], saiEm)).get(loja.id);
        if (!turno) recusar('Ninguém está na Escala até amanhã. Mande agora, ou monte a escala.', 'SEM_TURNO', 409);
        saiEm = turno! - MINUTOS_ANTES_DO_TURNO * 60_000;
      }
      await tx.execute(sql`
        insert into foto_recado (id, tenant_id, unidade_id, foto_certa_id, faltam, quando, sai_em, criado_em)
        values (${d.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${certa.id}::uuid, ${JSON.stringify(faltam)}::jsonb, ${d.quando}, ${instante(saiEm)}, ${instante(this.relogio.agora())})`);
      await anotarFoto(this.auditoria, tx, u, 'certa_mandada', { nome: certa.nome, faltam: frase(faltam), quando: d.quando }, { unidadeId: loja.id, tipo: 'foto_certa', id: certa.id });
      return { feito: d.quando === 'agora' ? 'Mandei a foto certa para a tela da cozinha.' : `A foto certa aparece na tela da cozinha ${quandoSai(saiEm, naLoja)}.` };
    });
    // O aviso sai depois de gravado. Se falhar agora, a rotina do minuto manda.
    if (d.quando === 'agora') await this.recados.mandarOsQueChegaramAHora(u.tenantId).catch(() => undefined);
    return r;
  }

  /** "Está certo assim": a leitura errou, e a foto sai da conta; ou o jeito mudou, e esta vira a certa, com os pontos que a pessoa conferiu. */
  async estaCerto(u: AuthUser, unidade: string | null, id: string, d: EstaCertoDto): Promise<{ feito: string; certa?: CertaNaTela; repetido?: boolean }> {
    exigirFotos();
    exigirQueGrave(u);
    if (d.porque === 'leu_errado') {
      if (d.id !== undefined || d.pontos !== undefined || d.versao !== undefined) recusar('"Leu errado" não troca a foto certa.', 'CAMPO_A_MAIS');
      return naVez(this.db, 'foto', u.tenantId, async (tx) => {
        const { foto, loja } = await this.fotos.achar(tx, u, unidade, d.lojaId, id);
        if (foto.situacao === 'fora') return { feito: 'Esta foto já estava fora da conta.', repetido: true };
        if (foto.situacao !== 'diferente') recusar('Esta foto não está marcada como diferente. Atualize a tela.', 'NAO_ESTA_DIFERENTE', 409);
        await this.decidir(tx, u.tenantId, foto.id, 'leu_errado');
        await anotarFoto(this.auditoria, tx, u, 'leu_errado', { nome: foto.nome, dia: foto.dia, pontos: frase(faltaNa(foto)) }, { unidadeId: loja.id, tipo: 'foto_conferida', id: foto.id });
        return { feito: 'Anotado. Esta foto saiu da conta.' };
      });
    }
    if (d.id === undefined || !d.pontos || d.versao === undefined) return recusar('Confira os pontos da foto certa nova.', 'FALTAM_OS_PONTOS');
    const lida = await this.fotos.achar(this.db, u, unidade, d.lojaId, id);
    const { nome, pontos } = conferirOTexto(lida.foto.nome, d.pontos);
    const jaFeita = linhas(await this.db.execute(sql`select 1 from foto_certa where id = ${idDaCerta(d.id)}::uuid`)).length > 0;
    if (!jaFeita && lida.foto.situacao !== 'diferente') recusar('Esta foto não está marcada como diferente. Atualize a tela.', 'NAO_ESTA_DIFERENTE', 409);
    if (lida.foto.gente !== false) recusar('Esta foto não serve de foto certa. Tire uma nova.', 'FOTO_COM_GENTE', 409);
    // A foto da tarefa sai em 30 dias, e a certa fica: ela ganha uma cópia. Fora da transação, que não espera rede.
    const url = jaFeita ? null : await this.copia(u.tenantId, lida.foto.url);
    return naVez(this.db, 'foto', u.tenantId, async (tx) => {
      const { foto, loja } = await this.fotos.achar(tx, u, unidade, d.lojaId, id);
      const feita = await this.gravar(tx, u, loja, { pedido: d.id!, daCerta: foto.tarefaId, nome, tipo: foto.tipo, url, pontos, versao: d.versao! });
      await this.decidir(tx, u.tenantId, foto.id, 'mudou');
      return { ...feita, feito: 'Esta é a foto certa agora. As próximas se comparam com ela.' };
    });
  }

  private async decidir(tx: Executor, tenantId: string, id: string, como: 'leu_errado' | 'mudou'): Promise<void> {
    await tx.execute(sql`
      update foto_conferida set decidido = ${como}, decidido_em = ${instante(this.relogio.agora())}, updated_at = clock_timestamp() where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and decidido is null`);
  }
  private async copia(tenantId: string, url: string): Promise<string> {
    const arquivo = await this.midia.abrirDaEmpresa(tenantId, url, MAIOR_FOTO);
    if (!arquivo) return recusar('Esta foto já saiu do checklist. Tire uma nova.', 'FOTO_SAIU', 409);
    return (await this.midia.uploadBuffer(tenantId, arquivo.buffer)).url;
  }
  private mudou(vale: FotoCerta | undefined, loja: LojaVista) {
    const certa = vale ? certaNaTela(vale, naHoraDela([loja], this.relogio.agora())[0]) : null;
    return conflito('Alguém mudou a foto certa enquanto você olhava. Confira como está agora e tente de novo.', 'MUDOU_NO_MEIO', { certa });
  }
  /** A foto certa que a tela mostrou, conferida: ela ainda é a que vale. */
  private async aQueVale(tx: Executor, u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<{ certa: FotoCerta; loja: LojaVista }> {
    const loja = await aLojaDaGravacao(tx, u, unidade, lojaId);
    const [certa] = await lerCertas(tx, u.tenantId, [loja.id], { id });
    if (!certa) throw CERTA_SUMIU();
    if (!certa.vale) throw this.mudou((await lerCertas(tx, u.tenantId, [loja.id], { tarefaId: certa.tarefaId }))[0], loja);
    return { certa, loja };
  }

  /**
   * De que tarefa é a foto certa. Quem escolheu uma tarefa da lista chega à que já existe com o mesmo título nesta loja, valendo ou não, e a versão nova
   * continua a conta dela; sem nenhuma, a tarefa escolhida é a primeira.
   */
  private async deQueTarefa(tx: Executor, tenantId: string, lojaId: string, tarefaId: string): Promise<{ da: string; titulo: string; serve: boolean } | null> {
    const [l] = linhas(
      await tx.execute(sql`
        select coalesce(c.tarefa_def_id, d.id)::text as da, btrim(d.titulo) as titulo, (d.deleted_at is null and not ${foiPedida(sql`d`)}) as serve
          from tarefa_def d left join foto_certa c on c.tenant_id = d.tenant_id and c.unidade_id = d.unidade_id and ${valeParaATarefa(sql`c`, sql`d`)}
         where d.id = ${tarefaId}::uuid and d.tenant_id = ${tenantId}::uuid and d.unidade_id = ${lojaId}::uuid
         order by (c.saiu_em is null) desc, c.tarefa_def_id = d.id desc, c.vale_desde desc, c.id limit 1`),
    );
    return l ? { da: String(l.da), titulo: String(l.titulo), serve: l.serve === true } : null;
  }

  /** A versão nova, com a de antes saindo na mesma gravação. `url` nula: a repetição de um toque que já trouxe a foto. */
  private async gravar(
    tx: Executor, u: AuthUser, loja: LojaVista,
    n: { pedido: string; nome: string; tipo: TipoDaFoto; url: string | null; pontos: string[]; versao: number } & ({ daTarefa: string; daCerta?: undefined } | { daCerta: string; daTarefa?: undefined }),
  ): Promise<CertaGuardada> {
    const id = idDaCerta(n.pedido);
    const [naLoja] = naHoraDela([loja], this.relogio.agora());
    const [feita] = await lerCertas(tx, u.tenantId, [loja.id], { id });
    const escolhida = n.daTarefa ? await this.deQueTarefa(tx, u.tenantId, loja.id, n.daTarefa) : null;
    const tarefaId = n.daCerta ?? escolhida?.da ?? '';
    if (feita) {
      const igual = (feita.tarefaId === tarefaId || !tarefaId) && feita.nome === n.nome && feita.tipo === n.tipo && (n.url === null || feita.url === n.url) && JSON.stringify(feita.pontos) === JSON.stringify(n.pontos);
      if (!igual) throw pedidoUsado();
      return { feito: 'Foto certa guardada.', certa: certaNaTela(feita, naLoja), repetido: true };
    }
    if (n.url === null || linhas(await tx.execute(sql`select 1 from foto_certa where id = ${id}::uuid`)).length) throw pedidoUsado();
    if (n.daTarefa && !escolhida?.serve) throw naoAchei('Esta tarefa não está mais nesta loja. Escolha outra.', 'TAREFA_NAO_ENCONTRADA');
    const [vale] = await lerCertas(tx, u.tenantId, [loja.id], { tarefaId });
    if ((vale?.versao ?? 0) !== n.versao) throw this.mudou(vale, loja);
    const titulo = escolhida?.titulo ?? vale?.tarefa;
    if (!titulo) throw CERTA_SUMIU();
    const agora = instante(this.relogio.agora());
    if (vale) await tx.execute(sql`update foto_certa set saiu_em = ${agora}, compara = false, recusa_repetida = false where id = ${vale.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
    await tx.execute(sql`
      insert into foto_certa (id, tenant_id, unidade_id, tarefa_def_id, tarefa, versao, nome, tipo, url, pontos, vale_desde)
      select ${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${tarefaId}::uuid, ${titulo}, coalesce(max(versao), 0) + 1, ${n.nome}, ${n.tipo}, ${n.url}, ${JSON.stringify(n.pontos)}::jsonb, ${agora}
        from foto_certa where tarefa_def_id = ${tarefaId}::uuid`);
    await derivarAsCertas(tx, { ligada: padraoPorFotoDisponivel(), tenantId: u.tenantId });
    const [certa] = await lerCertas(tx, u.tenantId, [loja.id], { id });
    await anotarFoto(this.auditoria, tx, u, vale ? 'certa_trocada' : 'certa_guardada', { nome: n.nome, tarefa: titulo, versao: certa.versao, pontos: frase(n.pontos) }, { unidadeId: loja.id, tipo: 'foto_certa', id });
    return { feito: 'Foto certa guardada.', certa: certaNaTela(certa, naLoja) };
  }
}
const idDaCerta = (pedido: string): string => uuidDeChave('foto-certa:', pedido.toLowerCase());
