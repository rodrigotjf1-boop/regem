import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { LinhaDaLista } from './cameras.frases';
import { linhaDaCopia, linhaDasNotas } from './copia-e-notas.frases';
import { Bloco, campos, emFrases, secao } from './copia-blocos';
import { gerarFolha } from './copia-pdf';
import { TEXTOS, conflito, exigirPresidente, linhas, lojasVisiveis, type Executor, type Loja } from './dados.comum';
import { Faixa, dataInteira, diaComSemana, quemFez } from './dados.frases';
import type { ConferiFolhaDto } from './dto/folha.dto';
import { lerCopias, lerFatos, lerNotas } from './folha-lida';
import { LinhaDaFolha, O_QUE_NAO_SAI, SituacaoDaFolha, avisoDaFolha, confereDeNovo, faixaDaFolha, montarFolha, noPapel, oSuporteVe, situacaoDaFolha } from './folha.regras';
import { lerAjustes } from './os-ajustes';
import type { Papel } from './papeis.service';
import { PedidosLeituraService } from './pedidos-leitura.service';
import { VezDoPedidoService } from './vez-do-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface FolhaNaTela {
  hoje: string;
  situacao: SituacaoDaFolha;
  faixa: Faixa;
  linhas: LinhaDaFolha[];
  /** Quem não é da loja e também pode abrir, e onde se muda. */
  suporte: { texto: string; onde: string };
  naoSai: readonly string[];
  /** Uma linha por loja. `null`: não deu para ler agora, e a tela diz isso em vez de mostrar vazio. */
  copias: LinhaDaLista[] | null;
  notas: LinhaDaLista[] | null;
  conferida: { dia: string; quem: string } | null;
  /** Quando a pergunta volta, se for conferida hoje. */
  deNovo: string;
  /** O que ainda foge do combinado, para o diálogo dizer antes do toque. */
  aviso: string | null;
  /** O que a pessoa está vendo. Volta no "Conferi": se um prazo mudou no meio, ela vê a de agora. */
  visto: string;
}
interface Conferida { dia: string; porId: string | null; porNome: string | null; visto: string }

/** Só o "até quando" de cada linha: é o que a loja confere, e o que fica guardado. */
type Prazos = Record<string, string>;
const osPrazos = (l: readonly LinhaDaFolha[]): Prazos => Object.fromEntries(l.map((x) => [x.id, x.ateQuando]));
/** O banco guarda as chaves noutra ordem: o resumo é sempre delas em ordem. */
const resumo = (p: Prazos): string => createHash('sha256').update(JSON.stringify(Object.keys(p).sort().map((k) => [k, p[k]]))).digest('hex').slice(0, 32);

/**
 * O QUE A LOJA GUARDA (fase CD2; CD-14): a folha montada do mapa dos dados e dos ajustes que já valem, com a cópia de segurança e as notas do mês numa
 * linha por loja. Só do presidente (e do C&O): diz quem abre o quê na empresa inteira. Conferir é um toque por ano, e o registro guarda só os prazos
 * que valiam naquele dia.
 */
@Injectable()
export class FolhaService {
  private readonly log = new Logger('DadosFolha');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly leitura: PedidosLeituraService,
  ) {}

  async ver(u: AuthUser, agora = new Date()): Promise<FolhaNaTela> {
    exigirPresidente(u);
    const hoje = dataNoFuso(agora);
    const { lojas, folha, aviso, suporte } = await this.montar(this.db, u, agora);
    const conferida = await this.ultima(this.db, u.tenantId);
    const [copias, notas] = await Promise.all([
      this.ouNada('a cópia de segurança', async () => (await lerCopias(this.db, u.tenantId, lojas, agora)).map((c) => linhaDaCopia(c, hoje))),
      this.ouNada('as notas', async () => (await lerNotas(this.db, u.tenantId, lojas, agora)).map(linhaDasNotas)),
    ]);
    return {
      hoje, situacao: situacaoDaFolha(conferida?.dia ?? null, hoje), faixa: faixaDaFolha(conferida?.dia ?? null, hoje), linhas: folha, suporte, naoSai: O_QUE_NAO_SAI, copias, notas,
      conferida: conferida && { dia: dataInteira(conferida.dia), quem: quemFez(conferida.porId, conferida.porNome, u.colaboradorId) },
      deNovo: diaComSemana(confereDeNovo(hoje), hoje), aviso, visto: resumo(osPrazos(folha)),
    };
  }

  /** A folha como vai à conversa com o Mister: sem o nome de quem cuida da contabilidade nem o de quem conferiu (nome de pessoa não sai da tela). */
  async semNomes(u: AuthUser, agora = new Date()): Promise<Pick<FolhaNaTela, 'hoje' | 'situacao' | 'faixa' | 'linhas' | 'suporte' | 'naoSai' | 'aviso'>> {
    exigirPresidente(u);
    const hoje = dataNoFuso(agora);
    const { folha, aviso, suporte } = await this.montar(this.db, u, agora, { semNome: true });
    const dia = (await this.ultima(this.db, u.tenantId))?.dia ?? null;
    return { hoje, situacao: situacaoDaFolha(dia, hoje), faixa: faixaDaFolha(dia, hoje), linhas: folha, suporte, naoSai: O_QUE_NAO_SAI, aviso };
  }

  /** A cópia de segurança, uma linha por loja (`lojaId`: só a dela). */
  async copias(u: AuthUser, lojaId: string | null, agora = new Date()): Promise<LinhaDaLista[]> {
    exigirPresidente(u);
    return (await lerCopias(this.db, u.tenantId, await lojasVisiveis(this.db, u, lojaId), agora)).map((c) => linhaDaCopia(c, dataNoFuso(agora)));
  }

  /** "Conferi, está certo". O mesmo toque de novo, no mesmo dia e com os mesmos prazos, devolve o que já ficou guardado. */
  async conferir(u: AuthUser, d: ConferiFolhaDto, agora = new Date()): Promise<{ dia: string; deNovo: string }> {
    exigirPresidente(u);
    const hoje = dataNoFuso(agora);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        // Dois toques juntos entram um de cada vez.
        await tx.execute(sql`select 1 from empresa where id = ${u.tenantId}::uuid for no key update`);
        const { folha } = await this.montar(tx, u, agora);
        const prazos = osPrazos(folha);
        if (resumo(prazos) !== d.visto) throw conflito(TEXTOS.folhaMudou, 'MUDOU');
        const ja = await this.ultima(tx, u.tenantId);
        if (ja && ja.dia === hoje && ja.porId === u.colaboradorId && ja.visto === d.visto) return;
        const [l] = linhas(
          await tx.execute(sql`
            insert into dados_folha_conferida (tenant_id, dia, por_id, por_nome, prazos)
            values (${u.tenantId}::uuid, ${hoje}::date, ${u.colaboradorId}::uuid, (select c.nome from colaborador c where c.id = ${u.colaboradorId}::uuid and c.tenant_id = ${u.tenantId}::uuid),
                    ${JSON.stringify(prazos)}::jsonb)
            returning id::text as id`),
        );
        await this.vez.trilhaDe(tx, u, 'dados.folha', { tipo: 'dados_folha_conferida', id: l.id, lojaId: null }, { dia: hoje });
      }),
    );
    return { dia: dataInteira(hoje), deNovo: diaComSemana(confereDeNovo(hoje), hoje) };
  }

  /** "Baixar a folha": a mesma da tela, em papel, para mostrar a quem perguntar. */
  async pdf(u: AuthUser, agora = new Date()): Promise<Papel> {
    exigirPresidente(u);
    const { folha, suporte } = await this.montar(this.db, u, agora);
    const conferida = await this.ultima(this.db, u.tenantId);
    const [empresa] = linhas(await this.db.execute(sql`select nome from empresa where id = ${u.tenantId}::uuid`));
    const quem = conferida && (conferida.porNome ? ` por ${quemFez(null, conferida.porNome, u.colaboradorId)}` : '');
    const bytes = await gerarFolha({
      titulo: 'O que a loja guarda',
      sub: [String(empresa?.nome ?? ''), `Tirada em ${dataInteira(dataNoFuso(agora))}. ${conferida ? `Conferida em ${dataInteira(conferida.dia)}${quem}.` : 'Ainda não foi conferida.'}`].filter(Boolean),
      abertura: 'Que dado de pessoa a loja guarda, para quê, quem vê e até quando. Quem decide é a loja. Os dados ficam no Regem, o sistema que ela usa.',
      secoes: [
        ...secao(
          'Os dados',
          ...folha.map((l): Bloco => {
            const { quemVe, ateQuando, nota } = noPapel(l);
            return {
              titulo: l.titulo,
              campos: campos(
                ['O que é', l.oQue], ['Para quê', l.paraQue], ['Quem vê', l.perfis.length ? emFrases(quemVe, `Perfis que abrem: ${l.perfis.join(', ')}`) : quemVe], ['Até quando', ateQuando],
                ['Hoje', l.tem ? '' : 'Não há nada guardado'],
              ),
              ...(nota ? { nota } : {}),
            };
          }),
        ),
        ...secao('Quem mais vê', { linhas: [{ texto: suporte.texto }] }),
        ...secao('O que não sai quando alguém pede para apagar', { linhas: O_QUE_NAO_SAI.map((texto) => ({ texto })) }),
      ],
      rodape: 'O que a loja guarda. A folha sai dos ajustes do Regem.',
    });
    return { nome: 'o-que-a-loja-guarda.pdf', mime: 'application/pdf', bytes };
  }

  /** `ex`: um só, usado em sequência. Dentro da transação que confere, é o dela. */
  private async montar(
    ex: Executor, u: AuthUser, agora: Date, o: { semNome?: boolean } = {},
  ): Promise<{ lojas: Loja[]; folha: LinhaDaFolha[]; aviso: string | null; suporte: { texto: string; onde: string } }> {
    const lojas = await lojasVisiveis(ex, u, null);
    const a = await lerAjustes(ex, u.tenantId);
    const contador = o.semNome ? null : await this.leitura.contador(u.tenantId, ex);
    const fatos = await lerFatos(ex, u.tenantId, lojas, { combinado: a.guardaImagemDias, meses: a.perguntarMeses, contador, agora });
    return { lojas, folha: montarFolha(fatos), aviso: avisoDaFolha(fatos), suporte: oSuporteVe(fatos.suporte) };
  }

  private async ultima(ex: Executor, tenantId: string): Promise<Conferida | null> {
    const [l] = linhas(await ex.execute(sql`select dia::text as dia, por_id::text as por_id, por_nome, prazos from dados_folha_conferida where tenant_id = ${tenantId}::uuid order by ordem desc limit 1`));
    return l ? { dia: l.dia, porId: l.por_id, porNome: l.por_nome, visto: resumo(l.prazos ?? {}) } : null;
  }

  /** A cópia e as notas são a mais nesta tela: sem uma delas, a folha continua. */
  private async ouNada<T>(oQue: string, ler: () => Promise<T>): Promise<T | null> {
    try {
      return await ler();
    } catch (e) {
      this.log.error(`não consegui ler ${oQue} para a folha: ${String((e as any)?.code ?? (e as any)?.name ?? 'erro')}`);
      return null;
    }
  }
}
