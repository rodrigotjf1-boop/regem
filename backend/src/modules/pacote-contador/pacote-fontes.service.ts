// AS LEITURAS DO MÊS, JUNTAS. Cada parte é lida uma vez, e todas no mesmo instante do banco: a tela, os arquivos, o retrato guardado e a
// comparação depois do envio partem da mesma leitura, e o número que a pessoa vê é o que vai. Só lê: nada aqui grava, manda ou corrige.
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { PontoOficialConsultaService } from '../ponto-oficial/ponto-oficial-consulta.service';
import { PontoService } from '../ponto/ponto.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { lerAReceber } from './fontes/a-receber';
import { lerBebida } from './fontes/bebida';
import { lerCadastro, type NoCadastro } from './fontes/cadastro';
import { lerCompra, type ComprasDoMes } from './fontes/compra';
import { lerRecorte, linhas, SEM_LOJA, texto, type Recorte } from './fontes/comum';
import { lerEquipe } from './fontes/equipe';
import { lerEstoque } from './fontes/estoque';
import { lerExtrato, type ContaComMovimentos } from './fontes/extrato';
import { lerGorjeta } from './fontes/gorjeta';
import { lerJornada } from './fontes/jornada';
import {
  comAsNotas, lerEmitidas, listarInutilizados, listarNotas, listarOficiais, listarSemNota, type Inutilizados, type NotaNaRelacao, type OficiaisEmitidas, type VendaSemNota,
} from './fontes/notas-emitidas';
import { lerCartoes, lerPonto, type EspelhoDaPessoa } from './fontes/ponto';
import { lerVendas, type DiasDeVenda } from './fontes/vendas';
import type { Fatos } from './pacote.composicao';
import type { ParteId } from './pacote.partes';
import type { SemNota } from './pacote.soma';
import type { OndeFica } from './pacote.textos';

const EM_CONFIGURACAO: OndeFica = { texto: 'Financeiro › Configuração', rota: '/fiscal-config' };
/** Um retrato só do banco, sem segurar quem está vendendo. */
const RETRATO = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** O que só os arquivos levam: as linhas, uma a uma. A tela recebe os totais. */
export type Detalhes = {
  vendas: DiasDeVenda | null;
  notas: { relacao: NotaNaRelacao[]; semNota: VendaSemNota[]; inutilizados: Inutilizados[]; oficiais: OficiaisEmitidas } | null;
  compra: ComprasDoMes | null;
  contas: ContaComMovimentos[];
  espelhos: EspelhoDaPessoa[];
  empresa: string;
  /** O CPF, a matrícula e o salário combinado de quem está nas partes da folha. */
  cadastro: Map<string, NoCadastro>;
};
export type MesLido = {
  recorte: Recorte;
  /** A hora do banco em que tudo foi lido: o documento que chegar depois é uma mudança, e não entra calado num arquivo já mandado. */
  lidoEm: Date;
  fatos: Partial<Fatos>;
  detalhes: Detalhes;
};

/** Quem está em alguma parte da folha: é de quem os arquivos levam o CPF. */
function pessoasDaFolha({ ponto, gorjeta, equipe, jornada }: Partial<Fatos>): string[] {
  return [
    ...(ponto?.ligada ? ponto.fatos.pessoas.map((p) => p.id) : []), ...(gorjeta?.ligada ? gorjeta.fatos.pessoas.map((p) => p.id) : []),
    ...(equipe?.ligada ? equipe.fatos.mudancas.map((m) => m.pessoaId) : []), ...(jornada?.ligada ? jornada.fatos.pessoas.map((p) => p.id) : []),
  ];
}

@Injectable()
export class PacoteFontesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relatorios: RelatoriosService,
    private readonly ponto: PontoService,
    private readonly oficial: PontoOficialConsultaService,
  ) {}

  /** As lojas do mês para quem olha; nulo, se a loja pedida não é desta empresa. */
  recorte(o: Pick<Recorte, 'tenantId' | 'mes' | 'hoje' | 'loja'>): Promise<Recorte | null> {
    return lerRecorte(this.db, o);
  }

  /**
   * Lê as partes pedidas. `comArquivos` traz também a relação das notas, uma a uma: só quem vai gerar os arquivos precisa. A leitura da
   * Secullum e a da bebida usam o serviço da tela, que lê pelo próprio banco: por isso ficam fora da transação (V136).
   */
  async ler(recorte: Recorte, partes: readonly ParteId[], comArquivos = false): Promise<MesLido> {
    const quer = (...ids: ParteId[]): boolean => ids.some((p) => partes.includes(p));
    const cartoes = quer('ponto') ? await lerCartoes(this.db, this.oficial, recorte) : null;

    const { temSemLoja, ...lido } = await this.db.transaction(async (tx) => {
      const lidoEm = new Date(linhas(await tx.execute(sql`select now() as em`))[0].em);
      const fatos: Partial<Fatos> = {};
      const detalhes: Detalhes = { vendas: null, notas: null, compra: null, contas: [], espelhos: [], empresa: '', cadastro: new Map() };

      const vendas = quer('vendas', 'emitidas', 'bebida') ? await lerVendas(tx, recorte) : null;
      const nVendas = vendas?.fatos.porLoja.reduce((s, l) => s + l.venda.quantos, 0) ?? 0;
      const notas = quer('vendas', 'emitidas') ? await lerEmitidas(tx, recorte, nVendas, lidoEm) : null;
      if (quer('emitidas') && notas)
        fatos.emitidas = notas.ligada ? { ligada: true, fatos: notas.fatos } : { ligada: false, porque: 'A emissão de notas não está ligada', onde: EM_CONFIGURACAO };
      if (quer('vendas') && vendas) {
        fatos.vendas = { ligada: true, fatos: { ...vendas.fatos, canais: comAsNotas(vendas.fatos.canais, notas?.porCanal ?? []) } };
        detalhes.vendas = vendas.detalhe;
      }
      if (comArquivos && fatos.emitidas?.ligada)
        detalhes.notas = {
          relacao: await listarNotas(tx, recorte), semNota: await listarSemNota(tx, recorte, lidoEm), inutilizados: await listarInutilizados(tx, recorte),
          oficiais: await listarOficiais(tx, recorte),
        };

      if (quer('compra')) {
        const compra = await lerCompra(tx, recorte);
        [fatos.compra, detalhes.compra] = [compra.parte, compra.detalhe];
      }
      if (quer('estoque')) fatos.estoque = (await lerEstoque(tx, recorte)).parte;
      if (quer('areceber')) fatos.areceber = (await lerAReceber(tx, recorte)).parte;
      if (quer('extrato')) {
        const extrato = await lerExtrato(tx, recorte);
        [fatos.extrato, detalhes.contas] = [extrato.parte, extrato.detalhe ?? []];
      }
      if (cartoes) {
        const ponto = await lerPonto(tx, recorte, this.ponto, cartoes);
        [fatos.ponto, detalhes.espelhos] = [ponto.parte, ponto.detalhe ?? []];
      }
      if (quer('gorjeta')) fatos.gorjeta = (await lerGorjeta(tx, recorte)).parte;
      if (quer('equipe')) fatos.equipe = (await lerEquipe(tx, recorte)).parte;
      if (quer('jornada')) fatos.jornada = (await lerJornada(tx, recorte)).parte;
      if (comArquivos) {
        detalhes.empresa = texto(linhas(await tx.execute(sql`select nome from empresa where id = ${recorte.tenantId}::uuid`))[0]?.nome) ?? 'Empresa';
        detalhes.cadastro = await lerCadastro(tx, recorte, pessoasDaFolha(fatos));
      }
      return { lidoEm, fatos, detalhes, temSemLoja: !!vendas?.detalhe.vendas.some((v) => v.loja.id === SEM_LOJA.id) };
    }, RETRATO);

    if (quer('bebida')) lido.fatos.bebida = (await lerBebida(this.relatorios, this.db, recorte, temSemLoja)).parte;
    return { recorte, ...lido };
  }

  /** As vendas sem nota, pelo motivo e uma a uma, sem ler a relação inteira das notas. Nulo: a emissão não está ligada. */
  async semNota(recorte: Recorte): Promise<{ grupos: SemNota[]; vendas: VendaSemNota[] } | null> {
    return this.db.transaction(async (tx) => {
      const agora = new Date(linhas(await tx.execute(sql`select now() as em`))[0].em);
      const notas = await lerEmitidas(tx, recorte, 0, agora);
      return notas.ligada ? { grupos: notas.fatos.semNota, vendas: await listarSemNota(tx, recorte, agora) } : null;
    }, RETRATO);
  }
}
