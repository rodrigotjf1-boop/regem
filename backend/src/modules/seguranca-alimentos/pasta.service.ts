import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { nomeDoAutor } from '../../common/autor-da-acao';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { planilhaDoMes, pontasDoMes, relogioDaLoja } from '../cozinha/cozinha-contas';
import { lerRetrato } from '../cozinha/cozinha-dados';
import { CozinhaLeituraService } from '../cozinha/cozinha-leitura.service';
import { folhaDoMes, type FolhaDoMes } from '../cozinha/cozinha-planilha-pdf';
import { lojasComARotina } from '../cozinha/cozinha.comum';
import { gerenteVe } from '../vencimentos/vencimentos.regras';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { aLojaDaTela, anotar, ehPresidente, exigirDisponivel, linhas, listaPg, oErro } from './alimentos.comum';
import { lerEquipeDaLoja, type EquipeDaLoja } from './equipe.leitura';
import { mesesDaPasta, nomeDaPasta, PAPEL_DA_PARTE, papelNaPasta, pastaEmTexto, type MesDaPasta, type OQueTemNaPasta, type PapelDaPasta, type PapelNaPasta, type ParteDaPasta } from './pasta';
import { pdfDaPasta } from './pasta-pdf';
import { lerProcedimentos, type ProcedimentosDaLoja } from './procedimentos.leitura';

const DIA_MS = 24 * 60 * 60_000;
/** As fotos que entram na folha. O papel guardado em PDF fica em Vencimentos, e a folha dele diz onde. */
const FOTO = ['image/jpeg', 'image/png'];

/**
 * A PASTA DO FISCAL (fase S3; SA-14), por loja: o texto assinado do manual e dos procedimentos, as planilhas de temperatura, o curso de cada
 * pessoa e os papéis de Vencimentos. Nada é copiado para cá: cada parte é lida de onde mora, na hora, por quem a sabe ler.
 *
 * O presidente e o gerente da loja montam, e o gerente só leva os papéis que ele já abre em Vencimentos; cada foto que entra fica anotada lá
 * como aberta. A parte que não se conseguiu ler vira uma linha que diz isso, na aba e na primeira folha, e a pasta sai do mesmo jeito.
 *
 * Exportado: "Quando o fiscal chega" monta a mesma pasta.
 */
@Injectable()
export class PastaDoFiscalService {
  private readonly log = new Logger('SegurancaDosAlimentos');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly cozinha: CozinhaLeituraService,
    private readonly vencimentos: VencimentosService,
  ) {}

  /** O que a loja tem para a pasta, para as linhas da aba. */
  async oQueTem(u: AuthUser, e: EquipeDaLoja, procedimentos: ProcedimentosDaLoja, agora: Date): Promise<OQueTemNaPasta> {
    return {
      e, procedimentos, planilhas: await this.ouNada('as planilhas', () => this.meses(u.tenantId, e, agora)), papeis: await this.ouNada('os papéis', () => this.papeis(u, e.loja.id)),
    };
  }

  async montar(u: AuthUser, unidade: string | null, lojaId?: string, agora = new Date()): Promise<{ bytes: Buffer; nome: string }> {
    exigirDisponivel();
    const { loja } = await aLojaDaTela(this.db, u, unidade, lojaId);
    const e = await lerEquipeDaLoja(this.db, { tenantId: u.tenantId, presidente: ehPresidente(u) }, loja, agora);
    const t = await this.oQueTem(u, e, await lerProcedimentos(this.db, u.tenantId, e, agora), agora);
    const texto = pastaEmTexto(t, { relogio: relogioDaLoja(loja.fuso), agora, quem: nomeDoAutor(u), planilhas: await this.planilhas(u, t, agora), papeis: await this.fotos(u, t) });
    const bytes = await pdfDaPasta(texto);
    await this.db.transaction((tx) => anotar(this.auditoria, tx, u, 'pasta_montada', { incompletas: texto.linhas.filter((l) => !l.ok).map((l) => l.nome) }, { unidadeId: loja.id, tipo: 'unidade', id: loja.id }));
    return { bytes, nome: nomeDaPasta(texto) };
  }

  // ─── Cada parte ──────────────────────────────────────────────────────────────

  /** Os meses da pasta numa leitura só, pela mesma conta da planilha que se imprime. Nulo: a loja não mede pelo Regem. */
  private async meses(tenantId: string, { loja, uf, hoje }: EquipeDaLoja, agora: Date): Promise<MesDaPasta[] | null> {
    const relogio = relogioDaLoja(loja.fuso);
    const meses = mesesDaPasta(uf, hoje);
    const r = await lerRetrato(this.db, tenantId, loja, agora.getTime(), {
      de: pontasDoMes(meses[0], relogio).de - DIA_MS, ate: pontasDoMes(meses[meses.length - 1], relogio).ate + DIA_MS,
    });
    const lidos = meses.map((mes) => {
      const p = planilhaDoMes({ mes, agora: r.agora, relogio: r.relogio, dias: r.dias, equipamentos: r.equipamentos });
      return { mes, temMedida: p.pedidas > 0 || p.equipamentos.some((x) => x.dias.some((d) => d.foraDeHora.length > 0)), brancos: p.brancos.length };
    });
    return lidos.some((m) => m.temMedida) || (await lojasComARotina(this.db, tenantId, [loja])).length ? lidos : null;
  }

  private async planilhas(u: AuthUser, t: OQueTemNaPasta, agora: Date): Promise<FolhaDoMes[]> {
    const r: FolhaDoMes[] = [];
    for (const m of t.planilhas ?? []) {
      if (!m.temMedida) continue;
      const folha = await this.ouNada(`a planilha de ${m.mes}`, async () => folhaDoMes(await this.cozinha.mes(u, t.e.loja.id, { lojaId: t.e.loja.id, mes: m.mes }, agora.getTime()), null));
      if (folha) r.push(folha);
    }
    return r;
  }

  /** O papel suspeito não é para mostrar a ninguém: nem é lido. */
  private async papeis(u: AuthUser, lojaId: string): Promise<OQueTemNaPasta['papeis']> {
    const lidos = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.tipo, p.nome, p.numero, p.orgao, to_char(p.vence_em, 'YYYY-MM-DD') as "venceEm", p.categoria, p.quem_abre as "quemAbre", p.situacao, p.arquivo_mime as mime,
               (p.arquivo_bytes is not null) as "temArquivo"
          from vencimento_papel p
         where p.tenant_id = ${u.tenantId}::uuid and p.unidade_id = ${lojaId}::uuid and p.tipo = any(${listaPg(Object.values(PAPEL_DA_PARTE))}::text[])
           and p.apagado_em is null and p.substituido_em is null and p.encerrado_em is null
           and not exists (select 1 from vencimento_ficha x where x.papel_id = p.id and x.suspeito)
         order by p.vence_em desc nulls last, p.id`),
    );
    return {
      naoSeAplica: lidos.filter((l) => l.situacao === 'nao_se_aplica').map((l) => String(l.tipo)),
      guardados: lidos
        .filter((l) => l.situacao === 'guardado')
        .map((l) => ({
          id: String(l.id), tipo: String(l.tipo), nome: String(l.nome), numero: l.numero ?? null, orgao: l.orgao ?? null, venceEm: l.venceEm ?? null, temArquivo: l.temArquivo === true, mime: l.mime ?? null,
          abre: ehPresidente(u) || gerenteVe({ categoria: l.categoria, quemAbre: l.quemAbre }),
        })),
    };
  }

  private async fotos(u: AuthUser, t: OQueTemNaPasta): Promise<Partial<Record<ParteDaPasta, PapelNaPasta[]>>> {
    const r: Partial<Record<ParteDaPasta, PapelNaPasta[]>> = {};
    for (const [parte, tipo] of Object.entries(PAPEL_DA_PARTE) as [ParteDaPasta, string][]) {
      const folhas: PapelNaPasta[] = [];
      for (const p of t.papeis?.guardados ?? []) if (p.tipo === tipo && p.abre) folhas.push(papelNaPasta(p, await this.foto(u, t.e.loja.id, p)));
      if (folhas.length) r[parte] = folhas;
    }
    return r;
  }
  private async foto(u: AuthUser, lojaId: string, p: PapelDaPasta): Promise<Pick<PapelNaPasta, 'imagem' | 'aviso'>> {
    if (!p.temArquivo) return { imagem: null, aviso: 'A foto deste papel não está no Regem. Mostre o papel da loja.' };
    if (!FOTO.includes(p.mime ?? '')) return { imagem: null, aviso: `Este papel está guardado ${p.mime === 'application/pdf' ? 'em PDF' : 'num formato que não entra aqui'}. Abra em Vencimentos › ${p.nome} e mostre na tela.` };
    const a = await this.ouNada('a foto de um papel', () => this.vencimentos.arquivo(u, lojaId, p.id));
    return { imagem: a?.bytes ?? null, aviso: null };
  }

  private async ouNada<T>(que: string, ler: () => Promise<T>): Promise<T | undefined> {
    try {
      return await ler();
    } catch (erro) {
      this.log.error(`A pasta do fiscal, ${que}: ${oErro(erro)}`);
      return undefined;
    }
  }
}
