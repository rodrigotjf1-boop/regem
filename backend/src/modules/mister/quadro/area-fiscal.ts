import { sql } from 'drizzle-orm';
import { sqlUnidadeOuRede } from '../../../common/filtro-unidade';
import { noPeriodoDeDias } from '../../../common/fuso-sql';
import { MAX_TENTATIVAS_CONSULTA_DA_NOTA } from '../../fiscal/fiscal.service';
import { conferenciaFiscalDisponivel } from '../../fiscal-conferencia/fiscal-conferencia.comum';
import { FiscalConferenciaService } from '../../fiscal-conferencia/fiscal-conferencia.service';
import { notasSefazDisponivel } from '../../notas-compra/notas-compra.regras';
import { NotasCompraService } from '../../notas-compra/notas-compra.service';
import { situacaoDoCertificado } from '../mister-agente.regras';
import { completar, diaDe, linhas, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/notas';
const CONFIGURACAO = '/fiscal-config';
const VAZIO = completar('A loja não emite nota fiscal pelo Regem', 'Configurar a nota fiscal', CONFIGURACAO);
/** Com quantos dias o certificado passa a pedir a pessoa no quadro. A tela dele avisa antes, com 60. */
const DIAS_DO_CERTIFICADO = 30;

/** Notas fiscais: o certificado de cada loja que emite, a nota que ficou sem resposta e as autorizadas do mês. */
async function dasNotas(c: ContextoDoQuadro): Promise<Parte> {
  const ajustes = linhas(
    await c.db.execute(sql`
      select fc.ativo, u.nome as loja,
             (select x.cert_valido_ate from fiscal_credencial x
               where x.tenant_id = fc.tenant_id and (x.unidade_id = fc.unidade_id or x.unidade_id is null) and x.cert_valido_ate is not null
               order by (x.unidade_id is null), x.updated_at desc limit 1) as "certAte"
        from fiscal_config fc left join unidade u on u.id = fc.unidade_id and u.tenant_id = fc.tenant_id
       where fc.tenant_id = ${c.tenantId}::uuid ${sqlUnidadeOuRede('fc.unidade_id', c.unidade)}
       order by u.nome nulls first`),
  ).filter((a) => a.ativo === true);
  if (!ajustes.length) return { falta: VAZIO };
  const vistos = new Set<string>();
  const pede: string[] = [];
  const datas: Parte['datas'] = [];
  let comCertificado = 0;
  for (const a of ajustes) {
    const s = situacaoDoCertificado(a.certAte, c.agora);
    if (!s) continue;
    comCertificado++;
    const dia = diaDe(new Date(a.certAte));
    if (vistos.has(dia)) continue;
    vistos.add(dia);
    if (s.situacao === 'vencido') pede.push(`O certificado da nota venceu em ${s.venceEm}`);
    else if (s.diasParaVencer <= DIAS_DO_CERTIFICADO) pede.push(s.diasParaVencer === 0 ? 'O certificado da nota vence hoje' : `O certificado da nota vence em ${plural(s.diasParaVencer, 'dia', 'dias')}`);
    datas.push(naData(c, dia, 'vence o certificado da nota'));
  }
  if (!comCertificado) return { falta: completar('Falta o certificado digital da nota fiscal', 'Mandar o certificado', CONFIGURACAO) };
  const [n] = linhas(
    await c.db.execute(sql`
      select count(*) filter (where status = 'autorizada' and ${noPeriodoDeDias(sql`coalesce(emitida_em, created_at)`, `${c.hoje.slice(0, 8)}01`, c.hoje)})::int as mes,
             count(*) filter (where status = 'pendente' and chave is not null and tentativas_consulta >= ${MAX_TENTATIVAS_CONSULTA_DA_NOTA})::int as paradas
        from nota_fiscal where tenant_id = ${c.tenantId}::uuid and coalesce(simulada, false) = false ${sqlUnidadeOuRede('unidade_id', c.unidade)}`),
  );
  const paradas = Number(n.paradas);
  return {
    pede: [...se(paradas, `${plural(paradas, 'nota', 'notas')} sem resposta da SEFAZ`), ...pede],
    fatos: [`${plural(Number(n.mes), 'nota autorizada', 'notas autorizadas')} neste mês`],
    datas,
  };
}

/** Notas fiscais › Conferência: os produtos à venda que travam a nota. */
async function dosProdutos(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(FiscalConferenciaService).lista(c.user, c.unidade, {}, c.agora);
  const trava = r.situacoes.find((s) => s.chave === 'trava')?.total ?? 0;
  return { pede: se(trava, `${plural(trava, 'produto trava', 'produtos travam')} a nota`) };
}

/** Estoque › Notas de compra: as que esperam a resposta da loja e estão perto do último dia seguro. */
async function dasCompras(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(NotasCompraService).listar(c.user, c.unidade, { situacao: 'prazo_chegando' });
  const n = r.contagens.prazo_chegando;
  return {
    pede: se(n, `${plural(n, 'nota de compra espera', 'notas de compra esperam')} a sua resposta, com o prazo chegando`),
    datas: r.itens.filter((i) => i.ultimoDiaSeguro).map((i) => naData(c, String(i.ultimoDiaSeguro), `responder à nota de ${nomeCurto(i.emitenteNome || 'compra', 40)}`)),
  };
}

export const FISCAL: LeitorDaArea = {
  area: 'Fiscal', href: TELA, vazio: VAZIO,
  fontes: [
    { soPresidente: true, ler: dasNotas },
    { soPresidente: true, ligada: conferenciaFiscalDisponivel, ler: dosProdutos },
    { soPresidente: true, ligada: notasSefazDisponivel, ler: dasCompras },
  ],
};
