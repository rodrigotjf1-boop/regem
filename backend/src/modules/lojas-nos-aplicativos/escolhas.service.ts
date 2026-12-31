import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { diaDaSemanaDe, somarDias } from '../../common/horario-da-data';
import { dataNoFuso } from '../../common/data';
import { gravarHorariosDosDias, NOMES_DOS_DIAS, recusaDoHorario, situacaoDoDia, textoDaJanela, type ColunaDoHorario } from '../../common/horarios-da-loja';
import { ehDia } from '../../common/regras-escala';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { NO, nivelDo, type Assunto } from './achado';
import { lerPelosIds, type AchadoLido, type Vivo } from './achados-guardados';
import { AchadosDaPessoaService, type LinhaPedida } from './achados-da-pessoa.service';
import { AchadosService } from './achados.service';
import { feito } from './andamento';
import { atorDe, conflito, ehPresidente, exigirLigado, exigirPresidente, linhas, lojasDaEmpresa, naAuditoria, recusa } from './comum';
import { DePropositoDto, HojeNaoAbreDto, IdsDto, JaMudeiDto } from './dto/aplicativos.dto';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { comoConfiroOFeriado, DIAS_DO_PEDIDO, naoUsa, nosDias, O_QUE_SE_PEDE } from './linha-do-achado';
import { AplicativosPinService } from './pin.service';
import { PresidenteRecebeService } from './presidente-recebe.service';
import { DE_PROPOSITO_DIAS } from './quadro';
import { RespostaDasAcoesService, type Resposta } from './resposta-das-acoes.service';

const MUDOU = () => conflito('Isto mudou enquanto você olhava. Confira de novo.', 'MUDOU');

/**
 * O QUE A PESSOA DIZ sobre um achado, sem mandar nada a aplicativo nenhum: "é de propósito", "hoje não abre", "já mudei no Portal", "volte a
 * avisar" e, de quem está na loja, "peça ao presidente". "Nunca às segundas" é a exceção que grava no cadastro: muda o horário da loja no Regem, com o PIN do presidente.
 */
@Injectable()
export class EscolhasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pessoa: AchadosDaPessoaService,
    private readonly achados: AchadosService,
    private readonly respostas: RespostaDasAcoesService,
    private readonly leitura: LeituraDosAplicativosService,
    private readonly conferencia: ConferenciaService,
    private readonly pin: AplicativosPinService,
    private readonly auditoria: AuditoriaService,
    private readonly doPresidente: PresidenteRecebeService,
  ) {}

  /** Preço, horário e foto: para sempre ou por 30 dias, e é com o presidente. O produto que "fica pausado" vale só hoje, e é de quem está na loja. */
  async deProposito(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    const { ids, prazo } = lerPelaPorta(DePropositoDto, corpo);
    const linha = await this.pessoa.pegar(u, unidade, ids, ['preco', 'foto', 'horario', 'voltou']);
    const soHoje = linha.assunto === 'voltou';
    if (!soHoje) exigirPresidente(u);
    if (soHoje !== (prazo === 'hoje')) throw recusa(soHoje ? 'Deixar pausado vale só para hoje.' : 'Diga se é sempre ou só por 30 dias.', 'PRAZO_ERRADO');
    const abertos = await this.pessoa.pendentes(u, linha, agora);
    const hoje = dataNoFuso(agora);
    const ate = soHoje ? hoje : prazo === '30dias' ? somarDias(hoje, DE_PROPOSITO_DIAS - 1) : null;

    if (linha.assunto === 'preco') {
      // O "de propósito" do preço é o "Ignorar" de "Conferir com os apps": dito num lugar, vale no outro.
      const [a] = abertos;
      await this.conferencia.ignorar(u.tenantId, linha.loja.id, { ...this.naConferencia(a), nome: a.visto.nome, ate }, atorDe(u));
      await this.achados.rever(u.tenantId, linha.loja.id, agora);
    } else if (!(await this.pessoa.calar(u, linha.loja, abertos.map((a) => a.id), ate, agora))) throw MUDOU();
    await this.auditar(u, linha, 'disse_que_e_de_proposito', abertos, { ate });
    return this.respostas.com(u, unidade, feito(soHoje ? 'Combinado. Não pergunto mais hoje.' : 'Guardado. Fica em "De propósito".'), agora);
  }

  /** Preço, foto e horário são do presidente: quem está na loja pede, e ele recebe pelo Mister, com a prévia. Nada muda no aplicativo. */
  async pedir(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    if (ehPresidente(u)) throw conflito('Quem acerta é você: não precisa pedir.', 'VOCE_ACERTA');
    const { ids } = lerPelaPorta(IdsDto, corpo);
    const linha = await this.pessoa.pegar(u, unidade, ids, O_QUE_SE_PEDE);
    const abertos = await this.pessoa.pendentes(u, linha, agora);
    const jaPediram = abertos.some((a) => a.pedidoEm && agora.getTime() - Date.parse(a.pedidoEm) < DIAS_DO_PEDIDO * 864e5);
    if (!jaPediram && !(await this.doPresidente.recebe(u.tenantId, linha.loja.id, 'aplicativo_diferenca')))
      throw conflito('O presidente não recebe este aviso pelo Mister agora. Fale com ele.', 'PRESIDENTE_NAO_RECEBE');
    if (jaPediram || !(await this.pessoa.pedir(u, linha.loja, abertos.map((a) => a.id), agora))) return this.respostas.com(u, unidade, feito('O pedido já está com o presidente.'), agora);
    await this.auditar(u, linha, 'pediu_ao_presidente', abertos);
    return this.respostas.com(u, unidade, feito(`Pedido feito. ${this.doPresidente.quando(agora, linha.loja.fuso)}`), agora);
  }

  async voltarAAvisar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    const { ids } = lerPelaPorta(IdsDto, corpo);
    const linha = await this.pessoa.pegar(u, unidade, ids);
    if (linha.assunto === 'horario' || nivelDo(linha.assunto) === 'pin') exigirPresidente(u);
    const calados = linha.lidos.filter((a) => a.situacao === 'proposito');
    if (!calados.length) throw MUDOU();
    if (linha.assunto === 'preco') await this.conferencia.desfazer(u.tenantId, linha.loja.id, this.naConferencia(calados[0] as Vivo), atorDe(u));
    else if (!(await this.pessoa.voltarAAvisar(u, linha.loja, calados.map((a) => a.id), agora))) throw MUDOU();
    // Se enquanto isso ficou certo, a revisão já a fecha.
    await this.achados.rever(u.tenantId, linha.loja.id, agora);
    await this.auditar(u, linha, 'voltou_a_avisar', calados);
    return this.respostas.com(u, unidade, feito('Combinado. Volto a avisar.'), agora);
  }

  /** "A loja não abre hoje?": só hoje, até a pessoa dizer, ou nunca neste dia da semana. */
  async hojeNaoAbre(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    const { id, quando, pin } = lerPelaPorta(HojeNaoAbreDto, corpo);
    if (quando === 'nunca') exigirPresidente(u);
    const linha = await this.pessoa.pegar(u, unidade, [id], ['loja_fechada']);
    const [a] = await this.pessoa.pendentes(u, linha, agora);
    if (quando === 'nunca') return this.nuncaNesteDia(u, unidade, linha, a, pin, agora);
    const ate = quando === 'hoje' ? dataNoFuso(agora) : null;
    if (!(await this.pessoa.calar(u, linha.loja, [a.id], ate, agora))) throw MUDOU();
    await this.auditar(u, linha, 'disse_que_a_loja_nao_abre', [a], { ate });
    return this.respostas.com(u, unidade, feito(ate ? 'Guardado. Hoje eu não pergunto mais.' : `Combinado. ${naoUsa(a.aplicativo)}, e eu não pergunto mais.`), agora);
  }

  /** O dia fica fechado no horário da semana da loja, no Regem: na entrega e, se ela tem horário próprio, também na retirada. */
  private async nuncaNesteDia(u: AuthUser, unidade: string | null, linha: LinhaPedida, a: Vivo, pin: string | undefined, agora: Date): Promise<Resposta> {
    const [t, { loja }] = [u.tenantId, linha];
    const dataDoDia = a.visto.dia ?? dataNoFuso(agora);
    const dia = diaDaSemanaDe(dataDoDia);
    const [c] = linhas(
      await this.db.execute(sql`
        select unidade_id::text as loja, horarios, horarios_retirada, horario_unico from cardapio_config
         where tenant_id = ${t}::uuid and (unidade_id = ${loja.id}::uuid or unidade_id is null) order by (unidade_id is null), created_at limit 1`),
    );
    if (!c) throw conflito('Esta loja não tem o horário cadastrado. Cadastre em Delivery › Configurações › Horários.', 'HORARIO_NAO_MUDA');
    if (!c.loja && (await lojasDaEmpresa(this.db, t)).length > 1)
      throw conflito('O horário desta loja é o mesmo de todas as lojas. Mude em Delivery › Configurações › Horários.', 'HORARIO_DA_REDE');
    const colunas: ColunaDoHorario[] = ['horarios', ...(c.horario_unico === false && situacaoDoDia(c.horarios_retirada, dia).janela ? ['horarios_retirada' as const] : [])];
    const mudanca = [{ dia, janela: null }];
    for (const coluna of colunas) {
      const motivo = recusaDoHorario(c[coluna], mudanca);
      if (motivo) throw conflito(motivo, 'HORARIO_NAO_MUDA');
    }
    await this.pin.conferir(u, 'horario', pin);

    // Entrega e retirada juntas, ou nenhuma.
    const gravados = await this.db.transaction(async (tx) => {
      const ids: string[] = [];
      for (const coluna of colunas) {
        const g = await gravarHorariosDosDias(tx, t, c.loja ?? null, coluna, mudanca);
        if ('erro' in g) throw conflito(g.erro, 'HORARIO_NAO_MUDA');
        ids.push(g.id);
      }
      return ids;
    });
    await this.auditoria.registrarVarias(
      colunas.map((coluna, i) =>
        naAuditoria(
          u, 'mudou_horario_da_loja',
          { conjunto: colunas.length > 1 || c.horario_unico === false ? (coluna === 'horarios' ? 'entrega' : 'retirada') : 'unico', dias: [{ dia: NOMES_DOS_DIAS[dia], de: textoDaJanela(situacaoDoDia(c[coluna], dia).janela), para: textoDaJanela(null) }] },
          c.loja ?? null, 'cardapio_config', gravados[i],
        ),
      ),
    );
    await this.achados.rever(t, loja.id, agora);
    return this.respostas.com(u, unidade, feito(`Horário mudado. ${loja.nome} não abre mais ${nosDias(dataDoDia)}.`), agora);
  }

  /** "Já mudei", depois de a pessoa entrar no Portal. O horário da semana dá para ler: se já está certo, a linha fecha agora. */
  async jaMudei(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    const { id, em } = lerPelaPorta(JaMudeiDto, corpo);
    if (!ehDia(em) || em > dataNoFuso(agora)) throw recusa('Diga o dia em que você mudou, de hoje para trás.', 'DATA_ERRADA');
    const linha = await this.pessoa.pegar(u, unidade, [id], ['horario', 'feriado']);
    const leu = linha.assunto === 'horario' && (await this.leitura.lerHorario(u.tenantId, linha.loja.id, agora).catch(() => false));
    if (leu) {
      await this.achados.rever(u.tenantId, linha.loja.id, agora);
      const [deAgora] = await lerPelosIds(this.db, u.tenantId, [id]);
      if (deAgora?.situacao === 'resolvido') {
        await this.auditar(u, linha, 'disse_que_ja_mudou', linha.lidos, { em, conferido: true });
        return this.respostas.com(u, unidade, feito('Conferi agora no iFood, e está certo.'), agora);
      }
    }
    const [a] = await this.pessoa.pendentes(u, linha, agora);
    if (!(await this.pessoa.jaMudou(u, linha.loja, [a.id], agora))) throw MUDOU();
    await this.auditar(u, linha, 'disse_que_ja_mudou', [a], { em });
    return this.respostas.com(u, unidade, feito(`Anotado. ${this.quandoConfiro(linha.assunto, a, leu)}`), agora);
  }
  private quandoConfiro(assunto: Assunto, a: Vivo, leu: boolean): string {
    if (assunto === 'feriado') return comoConfiroOFeriado(a.visto);
    return leu ? 'Olhei agora, e o iFood ainda mostra o horário antigo. Confiro de novo na próxima leitura.' : `Não consegui ler o horário ${NO.ifood} agora. Confiro na próxima leitura.`;
  }

  private naConferencia(a: Vivo) {
    return { canal: a.aplicativo, tipo: 'item', chave: a.visto.chave };
  }
  private auditar(u: AuthUser, { loja }: LinhaPedida, acao: string, quais: readonly AchadoLido[], mais: Record<string, unknown> = {}): Promise<unknown> {
    return this.auditoria.registrar(naAuditoria(u, acao, { ...RespostaDasAcoesService.oQue(quais), ...mais }, loja.id, 'aplicativo_achado', quais[0].id));
  }
}
