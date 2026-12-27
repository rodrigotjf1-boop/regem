import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { exigirPresidente, linhas } from '../governo/governo.comum';
import { ConsultaDosMesesDto } from './dto/pacote.dto';
import { lerAjustes } from './pacote-ajustes.service';
import { aoVivo, congelar, PacoteArquivosService } from './pacote-arquivos.service';
import { nomeDoZip, PacoteBaixarService, type Entrega } from './pacote-baixar.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { gerarArquivo } from './pacote.arquivos';
import { exigirDisponivel, trilhaDoMes } from './pacote.comum';
import type { Faixa } from './pacote.composicao';
import { historicoDe, lerArquivos, lerMeses, resumosDasPartes, type MesGuardado } from './pacote.guardado';
import { faixaDoQueNaoFoi, filtrarMeses, mesNaLista, mesPorDentro, nenhumMes, type FiltroDosMeses, type MesNaLista, type MesPorDentro, type NenhumMes } from './pacote.meses';
import { PARTES, partesDoMes } from './pacote.partes';
import { mesFechado } from './pacote.prazos';
import type { Historico } from './pacote.recebimento';

// OS MESES MANDADOS: a prova de que cada pacote chegou, com quem abriu, quem confirmou e o que mudou depois. Só o presidente vê: ali há contato e valor.
// Ler não grava nada. O que se baixa de um mês que já foi é o que foi; o de um que ainda não foi é o mês como ele está agora.

export type MesesNaTela = {
  /** O último mês que fechou e ainda não foi. */
  faixa: Faixa | null;
  /** Nenhum mês foi mandado ainda: a lista vem vazia. */
  vazio: NenhumMes | null;
  meses: MesNaLista[];
  contagens: Record<FiltroDosMeses, number>;
};
/** O mês que a rotina ainda não abriu: sem nada guardado. */
const AINDA_NAO_ABERTO = { mandadoEm: null, faltas: 0, lidoEm: null };
const SEM_HISTORIA: Historico = { envios: [], recibos: [], correcoes: [], mudancas: [] };

@Injectable()
export class PacoteMesesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly envio: PacoteEnvioService,
    private readonly recados: PacoteRecadosService,
    private readonly arquivos: PacoteArquivosService,
    private readonly baixar: PacoteBaixarService,
  ) {}

  async lista(u: AuthUser, consulta: unknown): Promise<MesesNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const { situacao = 'todos' } = lerPelaPorta(ConsultaDosMesesDto, consulta ?? {});
    const { tenantId } = u;
    const [hoje, guardados, temAlguem] = [hojeISO(), await lerMeses(this.db, tenantId), await this.temAlguem(tenantId)];
    const ultimo = mesFechado(hoje);
    const jaMandou = guardados.some((m) => m.mandadoEm);
    // Antes de escolher quem recebe não há mês a mandar: a tela do pacote é que diz por onde começar.
    const abertos: (Pick<MesGuardado, 'mes' | 'mandadoEm' | 'faltas' | 'lidoEm'> & { id?: string })[] =
      guardados.some((m) => m.mes === ultimo) || !(temAlguem || jaMandou) ? guardados : [{ mes: ultimo, ...AINDA_NAO_ABERTO }, ...guardados];
    const doUltimo = abertos.find((m) => m.mes === ultimo && !m.mandadoEm);
    const faixa = doUltimo && (temAlguem || jaMandou) ? faixaDoQueNaoFoi(doUltimo, hoje) : null;
    if (!jaMandou) return { faixa, vazio: nenhumMes(ultimo), ...filtrarMeses([], situacao) };
    const historicos = await historicoDe(this.db, tenantId, guardados.filter((m) => m.mandadoEm).map((m) => m.id));
    return { faixa, vazio: null, ...filtrarMeses(abertos.map((m) => mesNaLista(m, historicos.get(m.id ?? '') ?? SEM_HISTORIA, hoje)), situacao) };
  }

  async porDentro(u: AuthUser, mesPedido: string): Promise<MesPorDentro> {
    exigirDisponivel();
    exigirPresidente(u);
    const { tenantId } = u;
    const m = await this.envio.oMandado(tenantId, mesPedido);
    const [historicos, resumos, arquivos, trilha] = await Promise.all([
      historicoDe(this.db, tenantId, [m.id]), resumosDasPartes(this.db, tenantId, m.id), lerArquivos(this.db, tenantId, m.id), trilhaDoMes(this.db, tenantId, m.id),
    ]);
    const h = historicos.get(m.id)!;
    const recados = await this.recados.situacoes(this.db, tenantId, 'envio_id', h.envios.map((e) => e.id));
    return mesPorDentro({ m, h, resumos, arquivos, recados, trilha, hoje: hojeISO() });
  }

  /** "Baixar tudo", antes do envio, e "Baixar a cópia", depois dele. A leitura de agora também ocupa a vaga: ela pesa mais que o zip. */
  async tudo(u: AuthUser, mesPedido: string): Promise<Entrega> {
    exigirDisponivel();
    exigirPresidente(u);
    const { tenantId } = u;
    const de = `empresa:${tenantId}`;
    const { mes, guardado } = await this.mes.oMes(tenantId, mesPedido);
    if (guardado?.mandadoEm) return this.baixar.tudo(tenantId, guardado, PARTES, de);
    const partes = partesDoMes(mes, await lerAjustes(this.db, tenantId));
    return this.baixar.naVaga(mes, de, async () => {
      const { lido, compostas } = await this.mes.aoVivo({ tenantId, mes, partes, comArquivos: true });
      const lista = compostas.flatMap((c) => aoVivo(c.arquivos, (a) => gerarArquivo(a, lido, c)));
      return this.arquivos.tudo({ tenantId, lojas: lido.recorte.lojas }, nomeDoZip(mes), lista, congelar(lido));
    });
  }

  private async temAlguem(tenantId: string): Promise<boolean> {
    const [r] = linhas(await this.db.execute(sql`select exists (select 1 from pacote_pessoa where tenant_id = ${tenantId}::uuid and removida_em is null) as tem`));
    return !!r.tem;
  }
}
