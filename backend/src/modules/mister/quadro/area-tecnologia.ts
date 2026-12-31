import { sql } from 'drizzle-orm';
import { sqlUnidadeOuRede } from '../../../common/filtro-unidade';
import { PedidosLeituraService } from '../../dados-da-loja/pedidos-leitura.service';
import { LicencaService } from '../../licenca/licenca.service';
import { linhas, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/servidor';

/** Servidor local, loja por loja: com sinal, sem sinal, ou a loja que trabalha direto pela internet. */
async function doServidor(c: ContextoDoQuadro): Promise<Parte> {
  const pede: string[] = [];
  let comSinal = 0;
  for (const loja of c.lojas) {
    const s = await c.achar(LicencaService).minhaLojaServidor(c.tenantId, loja.id);
    if (!s.instalado) continue;
    if ('online' in s && s.online) comSinal++;
    else pede.push(c.lojas.length > 1 ? `O computador da ${loja.nome} está sem sinal` : 'O computador da loja está sem sinal');
  }
  const fato =
    comSinal === 1 && c.lojas.length === 1 ? 'O computador da loja está com sinal'
    : comSinal ? `${plural(comSinal, 'computador de loja', 'computadores de loja')} com sinal`
    : 'A loja usa o Regem pela internet, sem computador instalado';
  return { pede, fatos: se(comSinal || !pede.length, fato) };
}

/** As impressoras que o vigia do Regem viu paradas. */
async function dasImpressoras(c: ContextoDoQuadro): Promise<Parte> {
  let lidas: any[];
  try {
    lidas = linhas(
      await c.db.execute(sql`
        select count(*)::int as n from vigia_incidente i
         where i.tenant_id = ${c.tenantId}::uuid and i.situacao = 'aberto' and i.regra = 'impressora_parada' ${sqlUnidadeOuRede('i.unidade_id', c.unidade)}`),
    );
  } catch (e: any) {
    // O vigia ainda não anotou nada neste ambiente.
    if ((e?.cause?.code ?? e?.code) === '42P01') return {};
    throw e;
  }
  const n = Number(lidas[0].n);
  return { pede: se(n, plural(n, 'impressora parada', 'impressoras paradas')) };
}

/** Dados e câmeras: os pedidos com prazo. O gerente só tem a parte da loja dele, sem os dados de quem pediu. */
async function dosPedidosDeDados(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(PedidosLeituraService).listar(c.user, c.unidade, {}, c.agora);
  if (r.papel === 'gerente') {
    const n = r.pedidos.filter((p) => p.com === 'voce').length;
    return { pede: se(n, `${plural(n, 'pedido de dados pessoais espera', 'pedidos de dados pessoais esperam')} você`) };
  }
  const n = r.pede.length + r.casos.pede.length;
  return {
    pede: se(n, `${plural(n, 'pedido', 'pedidos')} em Dados e câmeras com prazo`),
    datas: r.dias.map((d) => ({ dia: null, texto: `${d.dia} · Dados e câmeras` })),
  };
}

export const TECNOLOGIA: LeitorDaArea = {
  area: 'Tecnologia e dados', href: TELA, vazio: { texto: 'Nada para mostrar desta loja agora', completar: null },
  fontes: [
    { chave: 'servidor', ler: doServidor },
    { chave: 'impressoras', ler: dasImpressoras },
    { ler: dosPedidosDeDados },
  ],
};
