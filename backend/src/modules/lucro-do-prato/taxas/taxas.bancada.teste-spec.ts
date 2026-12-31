// SÓ PARA AS SPECS de "Vale e maquininha" com Postgres: a bancada do lucro com as tabelas da conciliação e do envio das compras no mesmo esquema,
// os números do desenho no banco, e as rotas chamadas como o Nest as chama. O envio é o de verdade, com a rede de mentira: nenhum e-mail sai
// daqui, e o que sairia fica em `rede.saidas`. Operadora, loja, pessoa e número são inventados.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { pelaRota } from '../../../common/pela-rota.teste-spec';
import { aParteDaNuvem, inserir, inserirVarias } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { montarOsServicos, RedeDeMentira } from '../../compras-prontas/envio/envio.bancada.teste-spec';
import { TIPO_DO_VALE } from '../../vencimento-regras/regra-do-vale';
import { MAQUININHA_DO_DESENHO, parte, VALES_DO_DESENHO } from '../desenho-das-taxas.teste-spec';
import { LucroAjustesService } from '../lucro-ajustes.service';
import { abrirABancada, type Bancada, type Casa } from '../lucro.semente.teste-spec';
import { PerguntasService } from './perguntas.service';
import { TaxasController } from './taxas.controller';
import { TaxasService } from './taxas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const HOJE = '2027-01-05';
export const AGORA = new Date(`${HOJE}T12:00:00-03:00`);

const DA_CONCILIACAO = [
  '499_banco_e_repasses.sql', '520_banco_conta_identidade.sql', '526_banco_retificacao.sql', '528_banco_saldo_instante_e_correcao.sql', '532_banco_lancamento_instante.sql',
  '549_99_repasses_pela_api.sql', '407_taxas_e_margem_por_loja.sql', '619_conciliacao.sql',
];
const DO_ENVIO = [
  '623_pedido_pronto_e_precos.sql', '598_mister_pin_de_aprovacao.sql', '215_whatsapp_mensagem.sql', '226_campanha_marketing.sql', '300_marketing_consentimento.sql', '227_whatsapp_template.sql',
  '229_whatsapp_template_botoes_carrossel.sql', '236_whatsapp_template_evento.sql', '239_whatsapp_template_cabecalho_midia.sql', '240_whatsapp_template_lto_cabecalho_var.sql',
  '342_robo_pausa_e_config.sql',
];

export type LoteNovo = {
  canal?: 'vale' | 'maq';
  modalidade?: string;
  quemCobra?: string | null;
  de?: string | null;
  ate?: string | null;
  previsto?: string | null;
  vendas?: number | null;
  bruto: number;
  /** Em centésimos de 1%: o que o relatório escreve, e o que ele desconta. */
  taxa: number;
  semTaxaEscrita?: boolean;
  outras?: readonly { chave?: string; rotulo: string; centavos: number }[];
  /** As vendas uma a uma: dia, pedido, valor e o que caiu. */
  itens?: readonly { dia: string; pedido: string; bruto: number; valor: number }[];
};

/** `mais`: o que outra parte da peça precisa no mesmo esquema. */
export async function abrirAsTaxas(nome: string, mais: { migrations?: readonly string[]; textos?: readonly string[] } = {}) {
  const b: Bancada = await abrirABancada(nome, {
    agora: AGORA.toISOString(), migrations: [...DA_CONCILIACAO, ...DO_ENVIO, ...(mais.migrations ?? [])], textos: [aParteDaNuvem(), ...(mais.textos ?? [])],
  });
  Object.assign(process.env, { CONCILIACAO: '1', COMPRAS_PRONTAS: '1', RESEND_API_KEY: 're_de_mentira' });
  const rede = new RedeDeMentira();
  const registros: string[] = [];
  const espioes = [
    jest.spyOn(global, 'fetch').mockImplementation(rede.fetch as any),
    ...(['log', 'warn', 'error'] as const).map((nivel) => jest.spyOn(Logger.prototype, nivel).mockImplementation((t: unknown) => void registros.push(String(t)))),
  ];
  const compras = montarOsServicos(b.db, rede);
  const taxas = new TaxasService(b.db);
  const perguntas = new PerguntasService(b.db, compras.entrega, compras.desfecho, compras.pin, b.auditoria);
  const ajustes = new LucroAjustesService(b.db, b.auditoria);
  const ctl = new TaxasController(taxas, perguntas);

  /** As rotas daqui, por uma pessoa. `olhando`: a loja do seletor do alto. */
  const comoFaz = (u: AuthUser, olhando?: string) => {
    const pedir = (metodo: string, req: Record<string, unknown> = {}): Promise<any> => pelaRota(ctl, metodo, { user: u, headers: olhando ? { 'x-unidade-id': olhando } : {}, ...req } as any);
    return {
      ler: (query: Record<string, string> = {}) => pedir('ler', { query }),
      prova: (query: Record<string, string>) => pedir('prova', { query }),
      previa: (body: Record<string, unknown>) => pedir('previa', { body }),
      enviar: (id: string, body: unknown) => pedir('enviar', { params: { id }, body }),
      resolver: (id: string, body: unknown) => pedir('resolver', { params: { id }, body }),
      porFora: (id: string, body: unknown = {}) => pedir('porFora', { params: { id }, body }),
      desfecho: (id: string, body: unknown) => pedir('desfecho', { params: { id }, body }),
    };
  };

  /** Alguém da DMS leu a norma neste dia; nulo: ninguém leu. */
  const lerANorma = (dia: string | null, ativa = true) =>
    b.q('update vencimento_regra set conferida_em = $2::date, ativa = $3 where tipo = $1', [TIPO_DO_VALE, dia, ativa]);

  let n = 0;
  /** Um lote do relatório da operadora, ou da maquininha. O que ela paga é a venda menos tudo o que tirou. */
  const lote = async (casa: Casa, loja: string, x: LoteNovo): Promise<string> => {
    const taxa = parte(x.bruto, x.taxa);
    const outras = (x.outras ?? []).map((o, i) => ({ chave: o.chave ?? `outra${i}`, rotulo: o.rotulo, centavos: o.centavos }));
    const id = await inserir(b.q, 'conciliacao_informado', {
      tenant_id: casa.t, unidade_id: loja, canal: x.canal ?? 'vale', referencia: `ref-${++n}`, modalidade: x.modalidade ?? 'vr', quem_cobra: x.quemCobra ?? null, periodo_de: x.de ?? null,
      periodo_ate: x.ate ?? null, previsto_em: x.previsto ?? null, pedidos: x.vendas ?? null, bruto_centavos: x.bruto, valor_centavos: x.bruto - taxa - outras.reduce((s, o) => s + o.centavos, 0),
      retido_centavos: 0, taxa_centesimos: x.semTaxaEscrita ? null : x.taxa, partes: [{ chave: 'taxa', rotulo: 'Taxa', centavos: taxa }, ...outras], origem: 'arquivo', arquivo_nome: 'relatorio.csv',
      lido_em: AGORA.toISOString(), criado_em: AGORA.toISOString(),
    });
    await inserirVarias(b.q, 'conciliacao_informado_item', (x.itens ?? []).map((i, j) => ({
      id: randomUUID(), tenant_id: casa.t, informado_id: id, referencia: `v${j}`, tipo: 'venda', pedido: i.pedido, dia: i.dia, bruto_centavos: i.bruto, valor_centavos: i.valor, criado_em: AGORA.toISOString(),
    })));
    return id;
  };

  /** A empresa do desenho: os três vales na Loja Centro, e a maquininha com a antecipação ligada na Loja Norte. */
  const semear = async () => {
    const casa = await b.novaEmpresa(['Loja Centro', 'Loja Norte']);
    const [centro, norte] = casa.lojas;
    const vales: Record<string, string> = {};
    for (const v of VALES_DO_DESENHO)
      vales[v.nome] = await lote(casa, centro, { modalidade: v.modalidade, quemCobra: v.nome, de: v.de, ate: v.ate, previsto: v.previsto, vendas: v.vendas, bruto: v.vendeu, taxa: v.taxa, outras: v.outras });
    const m = MAQUININHA_DO_DESENHO;
    await lote(casa, norte, {
      canal: 'maq', modalidade: 'credito', quemCobra: 'Maquininha do teste', de: '2026-12-02', ate: '2026-12-02', previsto: '2026-12-04', bruto: m.antecipado, taxa: m.taxaDoCredito,
      outras: [{ chave: 'antecipacao', rotulo: 'Antecipação', centavos: parte(m.antecipado, m.taxaDaAntecipacao) }],
    });
    await casa.combinado(centro, 'debito', m.taxaDoDebito);
    // A resposta da operadora chega no e-mail de quem mandou: sem ele, a mensagem não sai.
    const paulo = await casa.pessoa('Paulo', 'presidente', { pin: true });
    await b.q('update colaborador set email = $2 where id = $1', [paulo.colaboradorId, `paulo.${randomUUID()}@loja.test`]);
    const gil: AuthUser = { ...(await casa.pessoa('Gil', 'gerente', { unidade: centro, valores: true })), unidadeId: centro };
    return { casa, t: casa.t, centro, norte, vales, paulo, gil };
  };
  const cadastrar = (casa: Casa, nome: string, email: string | null = `${nome.toLowerCase().replace(/[^a-z0-9]+/g, '')}@operadora.test`) =>
    inserir(b.q, 'fornecedor', { tenant_id: casa.t, nome, email });

  return {
    ...b, rede, registros, compras, taxas, perguntas, ajustes, comoFaz, lerANorma, lote, semear, cadastrar,
    fechar: async () => {
      for (const e of espioes) e.mockRestore();
      await b.fechar();
    },
  };
}
export type AsTaxas = Awaited<ReturnType<typeof abrirAsTaxas>>;
