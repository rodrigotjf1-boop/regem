import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ehTipoDeEquipamento, relogioDaLoja } from '../cozinha/cozinha-contas';
import { lerPedidoAberto } from '../cozinha/cozinha-dados';
import type { LojaDto } from './dto/manutencao.dto';
import { type AparelhoLido, lerAjustes, lerAparelhos, lerParadas, lerRegistros, lerServicos, lerTodoDia, oleoPorDia, type ServicoLido } from './manutencao-dados';
import { papelDoServico } from './manutencao-papel';
import { ManutencaoPrazosService } from './manutencao-prazos.service';
import { contar, type LojaDeAgora, serveDe, type ServicoNaConta, telaDaAgenda, telaDasOpcoes, telaDoAparelho, telaDosAparelhos, telaDoServico, telaDoTurno, todoDiaNaTela } from './manutencao-tela';
import { exigirQuemMuda, type Loja, linhas, lojaDaTela, lojasComARotina, lojasVisiveis, naoAcheiOAparelho, naoAcheiOServico, podeMudar, veQuantoCustou } from './manutencao.comum';

/** Quantas anotações de cada serviço entram na conta da lista: a última vez e as duas últimas falhas cabem com folga. */
const NA_LISTA = 60;
/** Quantas a gaveta mostra. */
const NA_GAVETA = 200;
/** Quantas vezes parou e voltou a gaveta do aparelho mostra. */
const PARADAS = 50;

const idsDe = (l: readonly { id: string }[]): string[] => l.map(({ id }) => id);

/**
 * A LEITURA DA MANUTENÇÃO: a agenda, os aparelhos, as gavetas, as opções do formulário e o bloco de Tarefas. Só lê, na nuvem e no servidor
 * da loja. As contas são puras (`manutencao-contas.ts`) e as frases são de `manutencao-tela.ts`; aqui fica quem vê o quê.
 */
@Injectable()
export class ManutencaoLeituraService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly prazos: ManutencaoPrazosService,
  ) {}

  /** As lojas que a pessoa vê, cada uma com o dia dela e os ajustes. */
  private async lojas(u: AuthUser, unidade: string | null, agora: number): Promise<LojaDeAgora[]> {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const ajustes = await lerAjustes(this.db, u.tenantId, idsDe(lojas));
    return lojas.map((l) => {
      const relogio = relogioDaLoja(l.fuso);
      return { ...l, agora, hoje: relogio.dia(agora), relogio, ajustes: ajustes.get(l.id)! };
    });
  }

  /** Cada serviço com as anotações dele e a conta feita. `comValor`: só para quem vê quanto custou a coluna é lida (MT-13). */
  private async contas(tenantId: string, lojas: readonly LojaDeAgora[], servicos: readonly ServicoLido[], porServico: number, comValor: boolean): Promise<ServicoNaConta[]> {
    const registros = await lerRegistros(this.db, tenantId, idsDe(servicos), porServico, comValor);
    const pelaVenda = new Map<string, number | null>();
    const contas: ServicoNaConta[] = [];
    for (const s of servicos) {
      const loja = lojas.find((l) => l.id === s.lojaId)!;
      // Só o óleo usado sem número informado olha a venda, e uma vez por loja.
      if (s.quandoEncher && s.porDia === null && !pelaVenda.has(loja.id)) pelaVenda.set(loja.id, await oleoPorDia(this.db, tenantId, loja.id, loja.relogio, loja.agora));
      contas.push(contar(s, registros.get(s.id) ?? [], loja, pelaVenda.get(loja.id) ?? null));
    }
    return contas;
  }

  /** Tarefas › Manutenção › Agenda. */
  async agenda(u: AuthUser, unidade: string | null, agora = Date.now()) {
    const lojas = await this.lojas(u, unidade, agora);
    const contas = await this.contas(u.tenantId, lojas, await lerServicos(this.db, u.tenantId, idsDe(lojas)), NA_LISTA, false);
    const aparelhos = await lerAparelhos(this.db, u.tenantId, idsDe(lojas));
    // Só quem traz de volta precisa achar o que saiu da agenda.
    const tirados = podeMudar(u) ? await lerServicos(this.db, u.tenantId, idsDe(lojas), { tirados: true }) : [];
    const todoDia: ReturnType<typeof todoDiaNaTela> = [];
    for (const l of lojas) todoDia.push(...todoDiaNaTela(await lerTodoDia(this.db, u.tenantId, l.id, l.ajustes.tarefas, l.hoje), l, lojas));
    return telaDaAgenda({ lojas, contas, aparelhos, tirados, todoDia, podeMudar: podeMudar(u) });
  }

  /** O bloco de Tarefas: o que chegou a hora ou passou dela, nas lojas que ligaram o lembrete. */
  async turno(u: AuthUser, unidade: string | null, agora = Date.now()) {
    const todas = await this.lojas(u, unidade, agora);
    const comLembrete = todas.filter((l) => l.ajustes.lembrar);
    return telaDoTurno(todas, await this.contas(u.tenantId, todas, await lerServicos(this.db, u.tenantId, idsDe(comLembrete)), NA_LISTA, false));
  }

  /** A gaveta de uma manutenção, também a que saiu da agenda. */
  async servico(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const lojas = await this.lojas(u, unidade, agora);
    const [s] = await lerServicos(this.db, u.tenantId, idsDe(lojas), { id });
    if (!s) throw naoAcheiOServico();
    const loja = lojas.find((l) => l.id === s.lojaId)!;
    const veValor = veQuantoCustou(u, loja.ajustes.gerenteVeValor);
    const [conta] = await this.contas(u.tenantId, lojas, [s], NA_GAVETA, veValor);
    return telaDoServico({ conta, loja, ...(await papelDoServico(this.db, u, s)), pessoa: { id: u.colaboradorId ?? null, nome: u.nome ?? null }, podeMudar: podeMudar(u), veValor });
  }

  /** O que o formulário da manutenção oferece nesta loja. */
  async opcoes(u: AuthUser, unidade: string | null, q: LojaDto, agora = Date.now()) {
    exigirQuemMuda(u);
    const lojas = await this.lojas(u, unidade, agora);
    const { id } = lojaDaTela(lojas, q.lojaId);
    const loja = lojas.find((l) => l.id === id)!;
    return telaDasOpcoes({
      loja,
      lojas,
      aparelhos: await lerAparelhos(this.db, u.tenantId, [id]),
      servicos: await lerServicos(this.db, u.tenantId, [id]),
      regras: await this.prazos.daLoja(u.tenantId, id, loja.hoje),
      pelaVenda: await oleoPorDia(this.db, u.tenantId, id, loja.relogio, agora),
    });
  }

  /** Tarefas › Manutenção › Aparelhos. */
  async aparelhos(u: AuthUser, unidade: string | null, agora = Date.now()) {
    const lojas = await this.lojas(u, unidade, agora);
    return telaDosAparelhos({
      lojas,
      aparelhos: await lerAparelhos(this.db, u.tenantId, idsDe(lojas)),
      podeMudar: podeMudar(u),
      // Cadastrar um aparelho dos quatro da cozinha, na loja que mede a temperatura, põe o aparelho nas medidas: quem cadastra sabe antes.
      comAsMedidas: podeMudar(u) ? idsDe(await lojasComARotina(this.db, u.tenantId, lojas)) : [],
    });
  }

  /** A gaveta de um aparelho, também o que está fora de uso. */
  async aparelho(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const lojas = await this.lojas(u, unidade, agora);
    const [a] = await lerAparelhos(this.db, u.tenantId, idsDe(lojas), { id });
    if (!a) throw naoAcheiOAparelho();
    const loja = lojas.find((l) => l.id === a.lojaId)!;
    const mudar = podeMudar(u);
    const presidente = u.categoria === 'presidente' && !ehServidorLocal();
    const dele = a.emUso ? (await lerServicos(this.db, u.tenantId, [loja.id])).filter((s) => serveDe(s, a)) : [];
    const daEmpresa: Loja[] = presidente ? await lojasVisiveis(this.db, u, null) : [];
    return telaDoAparelho({
      loja,
      lojas: daEmpresa,
      aparelho: a,
      servicos: await this.contas(u.tenantId, lojas, dele, NA_LISTA, false),
      paradas: await lerParadas(this.db, u.tenantId, id, PARADAS),
      pedidoDesde: await lerPedidoAberto(this.db, u.tenantId, loja.id, a),
      temMedidas: mudar && (await this.temMedidas(u.tenantId, a)),
      comAsMedidas: mudar && (await lojasComARotina(this.db, u.tenantId, [loja])).length > 0,
      podeMudar: mudar,
      presidente,
    });
  }

  private async temMedidas(tenantId: string, a: Pick<AparelhoLido, 'id' | 'tipo'>): Promise<boolean> {
    if (!ehTipoDeEquipamento(a.tipo)) return false;
    return linhas(await this.db.execute(sql`select 1 as ha from cozinha_medida where aparelho_id = ${a.id}::uuid and tenant_id = ${tenantId}::uuid limit 1`)).length > 0;
  }
}
