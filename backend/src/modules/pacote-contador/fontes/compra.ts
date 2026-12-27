// AS COMPRAS DO MÊS: as notas que a SEFAZ entregou contra o CNPJ de cada loja (Estoque › Notas de compra) e os cupons do atacarejo lançados
// pela foto no Mister. A nota que o fornecedor cancelou, e a que a loja respondeu que não conhece, ficam de fora e são contadas. A que chegou
// só com o resumo conta no total: o arquivo oficial dela ainda não existe no Regem.
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso } from '../../../common/data';
import { instanteDe, noFuso } from '../../../common/fuso-sql';
import { diaCurto } from '../../../common/horario-da-data';
import { notasSefazDisponivel } from '../../notas-compra/notas-compra.regras';
import type { ComprasDaLoja, FatosCompra, Loja } from '../pacote.fatos';
import { EM_NOTAS_DE_COMPRA } from '../pacote.fiscal';
import { mesSeguinte, primeiroDiaDoMes, somarDias } from '../pacote.prazos';
import { somar } from '../pacote.soma';
import { inteiro, ligada, linhas, lojaDe, lojasComLinha, naoLigada, noMes, texto, type Executor, type Lida, type Recorte } from './comum';

// ─── A busca de cada loja ────────────────────────────────────────────────────────────────────────────────────────────────

type Fila = { loja: string; ligada: boolean; ultima: Date | null; desfecho: string | null };

const EM_DIA: readonly string[] = ['continua', 'em_dia', 'nada_novo'];
const PAROU: Readonly<Record<string, string>> = {
  bloqueado: 'a SEFAZ pediu uma pausa na busca',
  sem_resposta: 'a SEFAZ não respondeu à última busca',
  certificado_invalido: 'o certificado digital não serve para buscar as notas',
  recusou_a_chamada: 'a SEFAZ recusou a última busca',
};

/** Por que pode faltar nota da loja. A busca que rodou depois do fim do mês já trouxe o mês inteiro. */
function porqueParou(f: Fila | undefined, mes: string, hoje: string): string | null {
  if (!f?.ligada) return 'a busca das notas na SEFAZ não está ligada';
  if (!f.ultima) return 'a primeira busca das notas na SEFAZ ainda não aconteceu';
  if (f.desfecho && !EM_DIA.includes(f.desfecho)) return PAROU[f.desfecho] ?? 'a SEFAZ não aceitou a última busca';
  const [dia, viraOMes] = [dataNoFuso(f.ultima), primeiroDiaDoMes(mesSeguinte(mes))];
  return dia < (hoje < viraOMes ? somarDias(hoje, -1) : viraOMes) ? `a última busca das notas foi em ${diaCurto(dia)}` : null;
}

// ─── Os cupons por foto ──────────────────────────────────────────────────────────────────────────────────────────────────

export type CupomDoAtacarejo = {
  id: string;
  loja: Loja;
  /** O dia impresso no cupom; quando a leitura não pegou, o dia em que a foto chegou. */
  dia: string;
  diaImpresso: boolean;
  quem: string | null;
  cnpj: string | null;
  centavos: number;
  /** O endereço da foto na mídia da empresa. */
  foto: string | null;
};
/** O que o PDF consegue desenhar: a foto do WhatsApp chega em JPEG. */
const DA_PARA_DESENHAR = /\.(jpe?g|png)$/i;

async function lerCupons(ex: Executor, r: Recorte): Promise<CupomDoAtacarejo[]> {
  const nota = (campo: string): SQL => sql`d.dados->'nota'->>${sql.raw(`'${campo}'`)}`;
  return linhas(await ex.execute(sql`
    select x.* from (
      select d.id::text as id, coalesce(d.dados #>> '{nota,loja,id}', d.unidade_id::text) as loja, d.criado_em,
             coalesce(d.valor_centavos, round((${nota('valorTotalCentavos')})::numeric), 0)::bigint as centavos,
             ${nota('dataEmissao')} as impresso, ${noFuso('d.criado_em')}::date::text as chegou,
             ${nota('emitenteNome')} as quem, ${nota('emitenteCnpj')} as cnpj, ${nota('fotoRef')} as foto
        from mister_documento d
       where d.tenant_id = ${r.tenantId}::uuid and d.tipo = 'nota' and d.situacao = 'lancado' and ${nota('especie')} = 'cupom'
         and d.criado_em >= ${instanteDe(`${somarDias(primeiroDiaDoMes(r.mes), -2)} 00:00:00`)}) x
     where left(coalesce(x.impresso, x.chegou), 7) = ${r.mes}
     order by coalesce(x.impresso, x.chegou), x.criado_em, x.id`)).map((l): CupomDoAtacarejo => ({
    id: String(l.id), loja: lojaDe(r, l.loja), dia: String(l.impresso ?? l.chegou), diaImpresso: !!l.impresso, quem: texto(l.quem), cnpj: texto(l.cnpj),
    centavos: inteiro(l.centavos), foto: DA_PARA_DESENHAR.test(String(l.foto ?? '')) ? String(l.foto) : null,
  }));
}

// ─── A leitura ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `oficiais`: as notas cujo arquivo inteiro está no Regem, na ordem da emissão. É a lista que o pacote guarda e o zip leva. */
export type ComprasDoMes = { oficiais: string[]; cupons: CupomDoAtacarejo[] };

export async function lerCompra(ex: Executor, r: Recorte): Promise<Lida<FatosCompra, ComprasDoMes>> {
  const filas = linhas(await ex.execute(sql`
    select unidade_id::text as loja, ligada, ultima_busca_em as ultima, ultimo_desfecho as desfecho
      from nota_compra_fila where tenant_id = ${r.tenantId}::uuid and ambiente = '1'`)).map((l): Fila => ({
    loja: String(l.loja), ligada: !!l.ligada, ultima: l.ultima ? new Date(l.ultima) : null, desfecho: texto(l.desfecho),
  }));
  const notas = linhas(await ex.execute(sql`
    select n.id::text as id, n.unidade_id::text as loja, round(coalesce(n.valor, 0) * 100)::bigint as centavos,
           (n.forma = 'completa' and n.conferencia = 'ok' and n.xml_completo is not null) as inteira,
           (n.cancelada_em is null and coalesce(n.situacao_sefaz, '1') = '1' and coalesce(n.resposta, '') not in ('desconhecimento', 'nao_realizada')) as vale
      from nota_compra n
     where n.tenant_id = ${r.tenantId}::uuid and n.ambiente = '1' and n.somos_destinatario and ${noMes(sql`coalesce(n.emitida_em, n.autorizada_em)`, r.mes)}
     order by coalesce(n.emitida_em, n.autorizada_em), n.id`)).map((l) => ({
    id: String(l.id), loja: lojaDe(r, l.loja), centavos: inteiro(l.centavos), inteira: !!l.inteira, vale: !!l.vale,
  }));
  const cupons = await lerCupons(ex, r);

  const semBusca = !(notasSefazDisponivel() && filas.some((f) => f.ligada)) && !notas.length;
  if (semBusca && !cupons.length) return naoLigada('A busca das notas de compra na SEFAZ ainda não está ligada', notasSefazDisponivel() ? EM_NOTAS_DE_COMPRA : null);

  const valem = notas.filter((n) => n.vale);
  return ligada({
    porLoja: semBusca ? [] : lojasComLinha(r, [notas]).map((loja): ComprasDaLoja => {
      const daqui = notas.filter((n) => n.loja.id === loja.id);
      return {
        loja,
        notas: somar(daqui.filter((n) => n.vale).map((n) => ({ centavos: n.centavos, quantos: 1 }))),
        soResumo: daqui.filter((n) => n.vale && !n.inteira).length,
        parada: porqueParou(filas.find((f) => f.loja === loja.id), r.mes, r.hoje),
        fora: daqui.filter((n) => !n.vale).length,
      };
    }),
    cupons: somar(cupons.map((c) => ({ centavos: c.centavos, quantos: 1 }))),
    semFoto: cupons.filter((c) => !c.foto).length,
    semBusca,
  }, { oficiais: valem.filter((n) => n.inteira).map((n) => n.id), cupons });
}
