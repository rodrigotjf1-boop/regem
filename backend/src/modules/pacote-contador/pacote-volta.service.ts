import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { cifrar } from '../../common/cifra-segredo';
import { hojeISO } from '../../common/data';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { conflito, linhas, type Executor } from '../governo/governo.comum';
import { MAX_PAGINAS_DA_GUIA } from '../agenda-obrigacoes/leitura-da-guia';
import { sha256 } from '../vencimentos/arquivo-do-papel';
import { medirOPapel } from '../vencimentos/leitor/leitura-em-passos';
import { lerAjustes } from './pacote-ajustes.service';
import { anotar, doEscritorio, naVezDaEmpresa, O_REGEM } from './pacote.comum';
import type { Cuida } from './pacote.partes';
import { somarDias } from './pacote.prazos';
import {
  BYTES_DO_PDF, DIAS_GUARDADA, FRASES_DA_ENTREGA, naoCabeHoje, nomeDaVolta, pareceContracheque, podeMandar, VEZES_POR_LINK_NO_DIA, type Cabe, type Entregue, type TipoDaVolta, type VoltaGuardada,
} from './pacote.volta';
import { fotoEmPdf } from './pacote.volta-pdf';

// O QUE O ESCRITÓRIO MANDA DE VOLTA (PC-11, a fase P4): receber o arquivo pela página dele, contar quanto já veio e apagar no prazo. Quem confere é `pacote-guias.service.ts`.
//
//  • A vez de mandar se toma ANTES de ler o arquivo, na mesma instrução que confere o teto do dia (V98). O que já chegou se conta de novo na vez da empresa, antes de gravar.
//  • O tipo sai dos bytes, nunca do nome. A foto vira PDF; o PDF com senha e o papel de saúde param aqui, sem ir a lugar nenhum e sem gastar IA (V127).
//  • O conteúdo fica cifrado. O nome do arquivo não vai para a trilha nem para o log: pode levar o nome de alguém da equipe.

/** De quem é o link, com a página já aberta. */
export type DeQuem = { tenantId: string; mesId: string; envioId: string; pessoaId: string; nome: string; cuida: Cuida };
export type ArquivoMandado = { originalname: string; buffer: Buffer };
type Pronta = { nome: string; recusa: string } | { nome: string; recusa: null; tipo: TipoDaVolta; conteudo: Buffer; bytes: number; sha: string };

export const guiasDesligadas = () => conflito('A loja não está recebendo guias por esta página. Mande do jeito de sempre.', 'GUIAS_DESLIGADAS');

@Injectable()
export class PacoteVoltaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Antes de ler um byte: a loja recebe por aqui, e este link ainda tem vez hoje. */
  async tomarAVezDeMandar(tenantId: string, envioId: string): Promise<void> {
    if (!(await lerAjustes(this.db, tenantId)).guias) throw guiasDesligadas();
    const hoje = hojeISO();
    const [vez] = linhas(await this.db.execute(sql`
      update pacote_envio set mandou_dia = ${hoje}::date, mandou_vezes = case when mandou_dia = ${hoje}::date then mandou_vezes + 1 else 1 end
       where id = ${envioId}::uuid and tenant_id = ${tenantId}::uuid and (mandou_dia is distinct from ${hoje}::date or mandou_vezes < ${VEZES_POR_LINK_NO_DIA}) returning id`));
    if (!vez) throw conflito('Foram muitos envios por este link hoje. Mande o que falta amanhã, ou fale com a loja.', 'MUITOS_ENVIOS');
  }

  /** `exigirAberto`: o link pode ter parado enquanto o arquivo subia. Devolve o que houve com cada um, na ordem em que foram escolhidos. */
  async receber(v: DeQuem, tipo: TipoDaVolta, arquivos: readonly ArquivoMandado[], exigirAberto: (tx: Executor) => Promise<unknown>): Promise<{ arquivos: Entregue[]; novos: number }> {
    const prontas: Pronta[] = [];
    for (const a of arquivos) prontas.push(await this.preparar(v.cuida, tipo, a)); // um por vez: cada um ocupa a memória só enquanto se prepara
    return naVezDaEmpresa(this.db, v.tenantId, async (tx) => {
      await exigirAberto(tx);
      if (!(await lerAjustes(tx, v.tenantId)).guias) throw guiasDesligadas();
      const ja = await this.jaHoje(tx, v.tenantId, v.envioId);
      const [L, chegou]: [Entregue[], Record<TipoDaVolta, number>] = [[], { guia: 0, contracheques: 0 }];
      for (const p of prontas) {
        if (p.recusa !== null) {
          L.push({ nome: p.nome, chegou: false, frase: p.recusa });
          continue;
        }
        const [igual] = linhas(await tx.execute(sql`select situacao from pacote_volta where mes_id = ${v.mesId}::uuid and tenant_id = ${v.tenantId}::uuid and sha256 = ${p.sha}`));
        const naoCabe = igual ? null : naoCabeHoje(ja, p.bytes);
        if (igual || naoCabe) {
          L.push(naoCabe ? { nome: p.nome, chegou: false, frase: naoCabe } : { nome: p.nome, chegou: igual.situacao !== 'recusada', frase: igual.situacao === 'recusada' ? FRASES_DA_ENTREGA.devolvido : FRASES_DA_ENTREGA.repetido });
          continue;
        }
        await tx.execute(sql`
          insert into pacote_volta (tenant_id, mes_id, pessoa_id, envio_id, tipo, nome, mime, conteudo, bytes, sha256)
          values (${v.tenantId}::uuid, ${v.mesId}::uuid, ${v.pessoaId}::uuid, ${v.envioId}::uuid, ${p.tipo}, ${p.nome}, 'application/pdf', ${p.conteudo}::bytea, ${p.bytes}, ${p.sha})`);
        for (const de of ['link', 'empresa'] as const) ja[de] = { arquivos: ja[de].arquivos + 1, bytes: ja[de].bytes + p.bytes };
        chegou[p.tipo]++;
        L.push({ nome: p.nome, chegou: true, frase: FRASES_DA_ENTREGA.chegou[p.tipo] });
      }
      if (chegou.guia || chegou.contracheques) await anotar(tx, v.tenantId, doEscritorio(v.nome), { acao: 'volta_chegou', mesId: v.mesId, pessoaId: v.pessoaId, detalhe: chegou });
      return { arquivos: L, novos: chegou.guia + chegou.contracheques };
    });
  }

  /** O que dá para saber do arquivo sem abrir a transação e sem IA. Cifrar é conta de processador: fica aqui fora. */
  private async preparar(cuida: Cuida, pedido: TipoDaVolta, a: ArquivoMandado): Promise<Pronta> {
    const nome = nomeDaVolta(a.originalname);
    const nao = (recusa: string): Pronta => ({ nome, recusa });
    const mime = tipoPelosBytes(a.buffer);
    if (mime !== 'application/pdf' && mime !== 'image/jpeg' && mime !== 'image/png') return nao(FRASES_DA_ENTREGA.tipo);
    const pdf = mime === 'application/pdf' ? a.buffer : await fotoEmPdf(a.buffer, mime);
    if (!pdf || pdf.length > BYTES_DO_PDF) return nao(FRASES_DA_ENTREGA.foto);
    let tipo = pedido;
    if (mime === 'application/pdf') {
      const medido = medirOPapel(pdf, mime);
      if (medido.problema === 'cifrado') return nao(FRASES_DA_ENTREGA.senha);
      if (medido.saude) return nao(FRASES_DA_ENTREGA.saude);
      // O contracheque mandado como guia iria à IA quando o presidente abrisse: o título de cada página diz que ele é da folha.
      if (medido.pdf && Array.from({ length: Math.min(medido.paginas, MAX_PAGINAS_DA_GUIA) }, (_, i) => medido.pdf!.textoDaPagina(i + 1) ?? '').some(pareceContracheque)) tipo = 'contracheques';
      // Quem pode mandar cada guia num arquivo é quem está na página: ao presidente, já não adiantaria dizer.
      if (tipo === 'guia' && medido.paginas > MAX_PAGINAS_DA_GUIA) return nao(FRASES_DA_ENTREGA.comprida);
    }
    if (!podeMandar(cuida, tipo)) return nao(FRASES_DA_ENTREGA.daFolha);
    // O resumo é o do arquivo como ele veio: a mesma foto, mandada de novo, é a mesma.
    return { nome, recusa: null, tipo, conteudo: Buffer.from(cifrar(pdf), 'utf8'), bytes: pdf.length, sha: sha256(a.buffer) };
  }

  private async jaHoje(tx: Executor, tenantId: string, envioId: string): Promise<Record<'link' | 'empresa', Cabe>> {
    const hoje = hojeISO();
    const [r] = linhas(await tx.execute(sql`
      select count(*)::int as todos, coalesce(sum(bytes), 0)::float8 as "bytesTodos", count(*) filter (where envio_id = ${envioId}::uuid)::int as dele, coalesce(sum(bytes) filter (where envio_id = ${envioId}::uuid), 0)::float8 as "bytesDele"
        from pacote_volta where tenant_id = ${tenantId}::uuid and ${noPeriodoDeDias(sql`criado_em`, hoje, hoje)}`));
    return { link: { arquivos: r.dele, bytes: r.bytesDele }, empresa: { arquivos: r.todos, bytes: r.bytesTodos } };
  }

  /** O que uma pessoa do escritório já mandou neste mês. */
  async daPessoa(ex: Executor, tenantId: string, mesId: string, pessoaId: string): Promise<Pick<VoltaGuardada, 'tipo' | 'nome' | 'situacao' | 'em'>[]> {
    const r = linhas(await ex.execute(sql`
      select tipo, nome, situacao, criado_em as em from pacote_volta where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid and pessoa_id = ${pessoaId}::uuid order by criado_em desc, id limit 60`));
    return r.map((x) => ({ tipo: x.tipo, nome: x.nome, situacao: x.situacao, em: new Date(x.em) }));
  }

  // ─── O que tem prazo ─────────────────────────────────────────────────────────────────────────────

  /**
   * De `pacote_volta v`: a guia que ninguém conferiu em trinta dias, e o contracheque sem link no prazo. O dia do prazo inteiro ainda é dela. O link que parou conta até
   * vencer, como nos arquivos que foram.
   */
  static aApagar() {
    return sql`v.conteudo is not null and case when v.tipo = 'contracheques'
      then not exists (select 1 from pacote_envio e where e.mes_id = v.mes_id and e.tenant_id = v.tenant_id and e.pessoa_id = v.pessoa_id and e.vence_em > clock_timestamp())
      else ${noFuso('v.criado_em')}::date < ${somarDias(hojeISO(), -DIAS_GUARDADA)}::date end`;
  }

  /** Ficam o nome, o tamanho e o resumo: o mesmo arquivo não volta. Quantos saíram, de cada tipo. */
  async apagarVencidas(tenantId: string, mesId: string): Promise<number> {
    return naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const r = linhas(await tx.execute(sql`
        update pacote_volta v set conteudo = null, leitura = null, apagado_em = clock_timestamp(), versao = v.versao + 1
         where v.tenant_id = ${tenantId}::uuid and v.mes_id = ${mesId}::uuid and ${PacoteVoltaService.aApagar()} returning v.tipo, v.situacao`));
      if (r.length) {
        const de = (tipo: TipoDaVolta): number => r.filter((x) => x.tipo === tipo).length;
        await anotar(tx, tenantId, O_REGEM, { acao: 'volta_apagada', mesId, detalhe: { guia: de('guia'), contracheques: de('contracheques') } });
      }
      return r.length;
    });
  }
}
