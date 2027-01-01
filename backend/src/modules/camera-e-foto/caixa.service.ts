import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerCasos, type CasoGravado } from './caixa.leitura';
import { brs, maiuscula } from './contas-das-fotos';
import {
  deVoce, DIAS_ACOMPANHANDO, DIAS_NA_TELA, doCaixa, doComum, ficaAte, ORDEM_DOS_CASOS, osTrinta, podeSer, porque, semExplicar, semValor, situacaoDoCaso, valor, type LinhaDoCaso, type MotivoDito, type OsTrinta,
  type SituacaoDoCaso, type TipoDoCaso,
} from './contas-do-caixa';
import type { ConversaDto, ExplicarDto } from './dto/caixa.dto';
import { anotarCaixa, conflito, instante, naVez, pedidoUsado, recusar, RelogioDaPeca, umTexto, type Executor } from './foto.comum';
import type { LojaNaFoto } from './fotos.leitura';
import { LigarOCaixaService, type CaixaLigadoNaTela } from './ligar-o-caixa.service';
import { acharCaso, asLojasDoCaixa } from './recortes.leitura';
import { RecortesService, type ImagensDoCaso, type RecorteDaLinha } from './recortes.service';

export interface CasoNaLista {
  id: string;
  versao: number;
  tipo: TipoDoCaso;
  lojaId: string;
  loja: string;
  /** "Caixa 2", ou "caixa do balcão". */
  caixa: string;
  dia: string;
  /** "Sábado, 10/07". */
  quando: string;
  situacao: SituacaoDoCaso;
  /** Quantos teve, e quantos ainda faltam olhar. */
  quantos: number;
  falta: number;
  /** A soma do que falta, e quantos registros não diziam o valor. */
  centavos: number;
  semValor: number;
  /** A primeira e a última hora do que falta; sem nada faltando, as do caso inteiro. */
  das: string;
  ate: string;
  /** "1 por sábado". */
  comum: string;
  /** Aconteceu de novo num caixa que você já acompanhava. */
  deNovo: boolean;
}
export interface LinhaNaTela {
  id: string;
  oque: LinhaDoCaso['oque'];
  hora: string;
  numero: number | null;
  nome: string | null;
  centavos: number | null;
  porque: string;
}
export interface CasoNaTela extends CasoNaLista {
  /** O que falta explicar, com o recorte de cada linha: é só nelas que ele se pede. */
  faltam: (LinhaNaTela & { recorte: RecorteDaLinha })[];
  imagens: ImagensDoCaso;
  /** O que você já explicou. O recorte que veio antes disso continua aqui até o prazo. */
  voce: (LinhaNaTela & { recorte: RecorteDaLinha })[];
  doCaixa: LinhaNaTela[];
  /** O motivo inocente vem primeiro. */
  podeSer: string[];
  conversa: { resultado: 'explicado' | 'acompanha'; dia: string; ate: string | null; texto: string | null } | null;
  /** Até quando o caso fica guardado. Nulo: ainda aberto. */
  fica: string | null;
}
/** O caso sem olhar o que há no cofre dos recortes: é o que a conversa e os avisos do Mister leem. */
export type CasoSemRecorte = Omit<CasoNaTela, 'faltam' | 'voce' | 'imagens'> & { faltam: LinhaNaTela[]; voce: LinhaNaTela[] };
export interface OCaixaNaTela {
  hoje: string;
  lojas: { id: string; nome: string }[];
  ligar: CaixaLigadoNaTela;
  casos: CasoNaLista[];
  trinta: OsTrinta;
}

const ddmm = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const linha = (l: LinhaDoCaso): LinhaNaTela => ({ id: l.id, oque: l.oque, hora: l.hora, numero: l.numero, nome: l.nome, centavos: l.centavos, porque: porque(l) });

export const TEXTO_NO_MAXIMO = 300;

/** O "vou acompanhar" do mesmo caixa, do mesmo tipo: enquanto ele vale, o caso novo dali é marcado. */
const deNovo = (c: CasoGravado, todos: readonly CasoGravado[]): boolean =>
  todos.some((x) => x.id !== c.id && x.lojaId === c.lojaId && x.caixa === c.caixa && x.tipo === c.tipo && x.conversa?.resultado === 'acompanha' && x.dia < c.dia && c.dia <= (x.conversa.ate ?? ''));

export function casoNaLista(c: CasoGravado, loja: LojaNaFoto, todos: readonly CasoGravado[]): CasoNaLista {
  const falta = semExplicar(c);
  const horas = falta.length ? falta : c.linhas;
  return {
    id: c.id, versao: c.versao, tipo: c.tipo, lojaId: loja.id, loja: loja.nome, caixa: c.caixa, dia: c.dia, quando: maiuscula(brs(c.dia, loja.hoje)), situacao: situacaoDoCaso(c, loja.hoje), quantos: c.linhas.length,
    falta: falta.length, centavos: valor(falta), semValor: semValor(falta), das: horas[0].hora, ate: horas[horas.length - 1].hora, comum: doComum(c), deNovo: deNovo(c, todos),
  };
}
export function casoSemRecorte(c: CasoGravado, loja: LojaNaFoto, vizinhos: readonly CasoGravado[]): CasoSemRecorte {
  const falta = semExplicar(c);
  return {
    ...casoNaLista(c, loja, vizinhos), faltam: falta.map(linha), voce: deVoce(c).map(linha), doCaixa: doCaixa(c).map(linha), podeSer: c.conversa ? [] : podeSer(c.tipo, falta),
    conversa: c.conversa ? { resultado: c.conversa.resultado, dia: ddmm(c.conversa.dia), ate: c.conversa.ate ? ddmm(c.conversa.ate) : null, texto: c.conversa.texto } : null,
    fica: guardadoAte(c, loja),
  };
}
function guardadoAte(c: CasoGravado, loja: LojaNaFoto): string | null {
  const ate = ficaAte(c.fechadoEm === null ? null : loja.relogio.dia(c.fechadoEm));
  return ate && (ate.slice(0, 4) === loja.hoje.slice(0, 4) ? ddmm(ate) : `${ddmm(ate)}/${ate.slice(0, 4)}`);
}

/**
 * RELATÓRIOS › CANCELAMENTOS DE ITENS › "CAIXA E CÂMERA" (fase OL2): os turnos que fugiram do comum. Só o presidente, e o servidor confere em cada porta:
 * o gerente também fica no caixa. A resposta não diz quem estava no turno, nem leva por onde descobrir: nem o turno, nem a pessoa, nem o motivo digitado.
 */
@Injectable()
export class CaixaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly ligar: LigarOCaixaService,
    private readonly auditoria: AuditoriaService,
    private readonly recortes: RecortesService,
  ) {}

  private lojasDe(ex: Executor, u: AuthUser, unidade: string | null): Promise<Map<string, LojaNaFoto>> {
    return asLojasDoCaixa(ex, u, unidade, this.relogio.agora());
  }

  async aba(u: AuthUser, unidade: string | null): Promise<OCaixaNaTela> {
    const lojas = await this.lojasDe(this.db, u, unidade);
    const hoje = [...lojas.values()][0].hoje;
    // O caso ainda aberto aparece até alguém olhar; o fechado, por 30 dias. O "acompanha" mais antigo entra na leitura só para marcar o que voltou.
    const todos = (await lerCasos(this.db, u.tenantId, sql`(k.fechado_em is null or k.dia >= ${somarDias(hoje, -DIAS_NA_TELA)}::date)`)).filter((c) => lojas.has(c.lojaId));
    const casos = todos.map((c) => casoNaLista(c, lojas.get(c.lojaId) as LojaNaFoto, todos)).sort((a, b) => ORDEM_DOS_CASOS[a.situacao] - ORDEM_DOS_CASOS[b.situacao]);
    return {
      hoje,
      lojas: [...lojas.values()].map(({ id, nome }) => ({ id, nome })),
      ligar: await this.ligar.situacao(this.db, u),
      casos,
      trinta: osTrinta(todos.filter((c) => c.dia >= somarDias(lojas.get(c.lojaId)!.hoje, -DIAS_NA_TELA)), hoje),
    };
  }

  async um(u: AuthUser, unidade: string | null, id: string): Promise<CasoNaTela> {
    const lojas = await this.lojasDe(this.db, u, unidade);
    return this.oCaso(this.db, u, lojas, id);
  }
  private async oCaso(ex: Executor, u: AuthUser, lojas: ReadonlyMap<string, LojaNaFoto>, id: string): Promise<CasoNaTela> {
    const c = await acharCaso(ex, u, lojas, id);
    const vizinhos = await lerCasos(ex, u.tenantId, sql`k.unidade_id = ${c.lojaId}::uuid and k.dia >= ${somarDias(c.dia, -DIAS_ACOMPANHANDO)}::date and k.conversa is not null`);
    const loja = lojas.get(c.lojaId) as LojaNaFoto;
    const { porLinha, imagens } = await this.recortes.doCaso(ex, u, c, loja);
    const comRecorte = (l: LinhaNaTela) => ({ ...l, recorte: porLinha.get(l.id) as RecorteDaLinha });
    const caso = casoSemRecorte(c, loja, vizinhos);
    return { ...caso, faltam: caso.faltam.map(comRecorte), imagens, voce: caso.voce.map(comRecorte) };
  }

  /** "Tem explicação": o que você sabe destas linhas. Sem nada mais faltando, o caso fecha. */
  explicar(u: AuthUser, unidade: string | null, id: string, d: ExplicarDto): Promise<CasoNaTela> {
    const texto = umTexto(d.texto, TEXTO_NO_MAXIMO);
    const quais = [...new Set(d.linhas.map((l) => l.toLowerCase()))].sort();
    return this.anotar(u, unidade, id, d, JSON.stringify(['explicar', quais, d.motivo, texto]), (c, em) => {
      const faltam = new Set(semExplicar(c).map((l) => l.id));
      if (quais.some((l) => !faltam.has(l))) recusar('Uma destas linhas não falta mais explicar. Atualize a tela.', 'LINHA_JA_EXPLICADA', 409);
      const linhas = c.linhas.map((l) => (quais.includes(l.id) ? { ...l, dita: { motivo: d.motivo as MotivoDito, texto, em } } : l));
      const fecha = !semExplicar({ linhas }).length;
      // O que você acompanhava e agora está todo explicado deixa de ser acompanhado.
      const conversa = c.conversa && fecha ? { ...c.conversa, resultado: 'explicado' as const, ate: null } : c.conversa;
      return { linhas, conversa, fecha, acao: 'explicou', detalhe: { motivo: d.motivo, linhas: quais.length, comTexto: texto !== null } };
    });
  }

  /** "Falei com a equipe": ficou explicado, e o caso fecha; ou você acompanha aquele caixa por 30 dias. */
  conversa(u: AuthUser, unidade: string | null, id: string, d: ConversaDto): Promise<CasoNaTela> {
    const texto = umTexto(d.texto, TEXTO_NO_MAXIMO);
    return this.anotar(u, unidade, id, d, JSON.stringify(['conversa', d.resultado, texto]), (c, em, loja) => {
      if (situacaoDoCaso(c, loja.hoje) !== 'olhar') recusar('Este caso não falta mais olhar. Atualize a tela.', 'NADA_FALTA', 409);
      const acompanha = d.resultado === 'acompanha';
      return {
        linhas: c.linhas, conversa: { resultado: d.resultado, em, dia: loja.hoje, ate: acompanha ? somarDias(loja.hoje, DIAS_ACOMPANHANDO) : null, texto }, fecha: !acompanha, acao: 'conversou',
        detalhe: { resultado: d.resultado, comTexto: texto !== null },
      };
    });
  }

  /** Uma anotação por vez: o mesmo toque de novo devolve o que ficou, e a tela velha recebe o caso de agora. */
  private async anotar(
    u: AuthUser, unidade: string | null, id: string, d: { id: string; versao: number }, oque: string,
    fazer: (c: CasoGravado, em: string, loja: LojaNaFoto) => { linhas: readonly LinhaDoCaso[]; conversa: CasoGravado['conversa']; fecha: boolean; acao: string; detalhe: Record<string, unknown> },
  ): Promise<CasoNaTela> {
    const lojas = await this.lojasDe(this.db, u, unidade);
    await naVez(this.db, 'caixa', u.tenantId, async (tx) => {
      const c = await acharCaso(tx, u, lojas, id);
      const toque = c.toques[d.id.toLowerCase()];
      if (toque !== undefined) {
        if (toque !== oque) throw pedidoUsado();
        return;
      }
      if (c.versao !== d.versao) throw conflito('O caso mudou depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU_NO_MEIO', { caso: await this.oCaso(tx, u, lojas, id) });
      if (c.fechadoEm !== null) throw conflito('Este caso já está fechado.', 'CASO_FECHADO', { caso: await this.oCaso(tx, u, lojas, id) });
      const loja = lojas.get(c.lojaId) as LojaNaFoto;
      const agora = this.relogio.agora();
      const n = fazer(c, new Date(agora).toISOString(), loja);
      await tx.execute(sql`
        update caixa_caso set linhas = ${JSON.stringify(n.linhas)}::jsonb, conversa = ${n.conversa ? JSON.stringify(n.conversa) : null}::jsonb,
               toques = toques || ${JSON.stringify({ [d.id.toLowerCase()]: oque })}::jsonb, fechado_em = ${n.fecha ? instante(agora) : null}, versao = versao + 1, updated_at = clock_timestamp()
         where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotarCaixa(this.auditoria, tx, u, n.acao, n.detalhe, { unidadeId: c.lojaId, tipo: 'caixa_caso', id: c.id });
    });
    return this.oCaso(this.db, u, lojas, id);
  }
}
