import { BancoDosPrazos, type Cenario, type LojaDoTeste } from '../banco-dos-prazos.teste-spec';
import { itensDaConvencao, resumoDaConvencao, type ItemDigitado } from '../convencao';
import { ITENS_DO_RIO } from '../equipe-do-prototipo.teste-spec';
import { travaDaEmpresa } from '../prazos-pessoas.comum';
import type { FormaDeDividir } from './conta-da-gorjeta';
import type { OrigemDaRegra } from './regras-da-gorjeta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS — o banco de verdade da gorjeta: o dos prazos das pessoas, com quem recebe o pacote do contador (631) por cima, e o novembro do
// protótipo (`mockups/regem-prazos-das-pessoas.html`): as horas de cada um no ponto e a taxa de serviço por forma de pagamento. Os dias daqui
// são sempre contados do mesmo hoje que a spec congela.

export const MES = '2026-11';
export const TOTAL = 842_640;
/** Os pontos de cada função no desenho. */
export const PONTOS_DO_DESENHO: Readonly<Record<string, number>> = { Atendente: 8, Cozinheiro: 6, Caixa: 6, Garçonete: 10, Garçom: 10 };
/** Os dias e as horas por dia: 84, 182, 176, 171, 160, 182 e 176 h no mês. */
const NO_PONTO: Readonly<Record<string, readonly [dias: number, horas: number]>> = {
  ana: [12, 7], bruno: [26, 7], carla: [22, 8], elisa: [19, 9], helena: [20, 8], igor: [26, 7], otavio: [22, 8],
};
/** A parte de cada um, no centavo: os números do protótipo (`conta-da-gorjeta.spec.ts`). */
export const PARTES: Readonly<Record<string, number>> = { ana: 65_372, bruno: 106_230, carla: 102_728, elisa: 166_349, helena: 124_518, igor: 106_230, otavio: 171_213 };
/** Três contas com os 10% dentro: 7.128,30 no cartão, 942,10 no Pix e 356,00 em dinheiro. */
const CONTAS = [[78_411.3, 'credito'], [10_363.1, 'pix'], [3_916, 'dinheiro']] as const;

/** Uma hora no relógio da loja. */
export const as = (dia: string, hora = '20:00'): string => `${dia}T${hora}:00-03:00`;

const DAQUI = ['pacote_pessoa', 'pedido_externo_pagamento', 'pedido_externo', 'comanda_pagamento', 'ponto_ajuste', 'fiscal_config', 'secullum_loja_periodo'];

export class BancoDaGorjeta extends BancoDosPrazos {
  private nsr = 0;
  private pedidos = 0;

  override async montar(): Promise<void> {
    await super.montar();
    await this.aplicar('631_pacote_do_contador');
  }
  override async limpar(): Promise<void> {
    for (const t of DAQUI) await this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]);
    await super.limpar();
  }
  override async desmontar(): Promise<void> {
    if (this.pool) await this.limpar().catch(() => {});
    await super.desmontar();
  }

  /** Duas ao mesmo tempo, presas atrás da vez da empresa: as duas partem do mesmo estado. */
  juntas = <V>(...tarefas: Array<() => Promise<V>>): Promise<Array<PromiseSettledResult<V>>> =>
    this.aoMesmoTempo((c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(this.T)]), tarefas);

  // ─── O ponto e as vendas ───────────────────────────────────────────────────

  /** Bate o ponto em dias seguidos, a partir de `desde`: entra às 10h e sai depois destas horas. */
  async bateu(pessoa: string, loja: LojaDoTeste | null, dias: number, horas: number, desde = `${MES}-01`): Promise<void> {
    const antes = this.nsr;
    this.nsr += dias * 2;
    await this.q(
      `insert into ponto_marcacao (tenant_id, unidade_id, colaborador_id, nsr, tipo, marcado_em, origem)
       select c.tenant_id, $2::uuid, c.id, $3::bigint + row_number() over (order by d, x.minuto), x.tipo, (d + x.minuto * interval '1 minute') at time zone 'America/Sao_Paulo', 'terminal'
         from colaborador c
        cross join generate_series($4::timestamp, $4::timestamp + ($5::int - 1) * interval '1 day', interval '1 day') d
        cross join (values ('entrada', 600), ('saida', 600 + $6::int)) x(tipo, minuto)
        where c.id = $1`,
      [pessoa, loja?.id ?? null, antes, desde, dias, Math.round(horas * 60)],
    );
  }
  /** Só a entrada: esqueceu a saída daquele dia. */
  async semSaida(pessoa: string, loja: LojaDoTeste, dia: string): Promise<void> {
    await this.novo('ponto_marcacao', { tenant_id: this.T, unidade_id: loja.id, colaborador_id: pessoa, nsr: ++this.nsr, tipo: 'entrada', marcado_em: as(dia, '10:00'), origem: 'terminal' });
  }

  /** Uma conta fechada do salão, com os 10% já dentro do total. */
  conta(loja: LojaDoTeste | null, total: number, forma: string | null, x: Record<string, unknown> = {}, t = this.T): Promise<string> {
    const em = as(`${MES}-20`);
    return this.novo('comanda', { tenant_id: t, unidade_id: loja?.id ?? null, status: 'fechada', total, forma, aberta_em: em, fechada_em: em, taxa_servico_pct: 10, ...x });
  }
  pagou(comanda: string, forma: string, valor: number, t = this.T): Promise<string> {
    return this.novo('comanda_pagamento', { tenant_id: t, comanda_id: comanda, forma, valor });
  }
  /** Um pedido de aplicativo com gorjeta. */
  pedidoComGorjeta(loja: LojaDoTeste | null, canal: string, gorjeta: number, x: Record<string, unknown> = {}): Promise<string> {
    return this.novo('pedido_externo', {
      tenant_id: this.T, unidade_id: loja?.id ?? null, canal, external_id: `gorjeta-${++this.pedidos}-${this.T}`, status: 'concluido', total: 80 + gorjeta, valor_bruto: 80,
      criado_em: as(`${MES}-21`), forma_pagamento: 'online', taxas_extras_detalhe: JSON.stringify([{ tipo: 'TIP', valor: gorjeta }]), ...x,
    });
  }

  // ─── A regra da loja ───────────────────────────────────────────────────────

  /** A regra já confirmada, com os pontos de cada função. */
  async regra(
    loja: LojaDoTeste, { forma = 'horas', origem = 'convencao', retem = 0, pontos = PONTOS_DO_DESENHO }: { forma?: FormaDeDividir; origem?: OrigemDaRegra; retem?: number; pontos?: Record<string, number> } = {},
  ): Promise<void> {
    await this.q(
      `insert into gorjeta_regra (unidade_id, tenant_id, forma, origem, retem, confirmada_em, confirmada_por_nome) values ($1, $2, $3, $4, $5, $6, 'Paula Presidente')
       on conflict (unidade_id) do update set forma = excluded.forma, origem = excluded.origem, retem = excluded.retem, confirmada_em = excluded.confirmada_em`,
      [loja.id, this.T, forma, origem, retem, as('2026-12-28', '10:05')],
    );
    for (const [nome, valem] of Object.entries(pontos))
      await this.q(
        `insert into gorjeta_funcao (unidade_id, funcao_id, tenant_id, entra, pontos) values ($1, $2, $3, true, $4) on conflict (unidade_id, funcao_id) do update set entra = true, pontos = excluded.pontos`,
        [loja.id, await this.funcao(this.T, nome), this.T, valem],
      );
  }

  /** Até quanto a convenção deixa a loja ficar, já conferido, e o regime dela na configuração da nota. */
  async deixaFicar(c: Cenario, porcento: number, crt = 1, conferida = true): Promise<void> {
    const itens: ItemDigitado[] = [...ITENS_DO_RIO, { chave: 'gorjeta_loja', partes: { porcento }, clausula: '9ª', pagina: 3 }];
    await this.q(`update prazo_pessoa_convencao set itens = $2, conferida_em = $3, conferida_resumo = $4 where id = $1`, [
      c.convencao, JSON.stringify(itens), conferida ? as('2026-12-27') : null, conferida ? resumoDaConvencao(itensDaConvencao([], itens)) : null,
    ]);
    await this.regime(crt);
  }
  /** O regime da empresa inteira. No Simples, com a alíquota de 8,5% do protótipo no mês de hoje. */
  async regime(crt: number, competencia = '2026-12'): Promise<void> {
    await this.q(`delete from fiscal_config where tenant_id = $1`, [this.T]);
    const aliquota = { competencia, origem: 'regem', rbt12: '600000.00', faixa: 3, efetiva: '8.5000', pIBSSN: '0.0145', pCBSSN: '1.3031', motivo: null };
    await this.novo('fiscal_config', { tenant_id: this.T, uf: 'RJ', crt, ibscbs_aliquota: crt === 1 ? JSON.stringify(aliquota) : null });
  }

  /** O contador do cadastro, que recebe a planilha pelo WhatsApp. */
  contador(whatsapp = '21900000001', nome = 'Rita Moraes, Contábil Horizonte'): Promise<string> {
    return this.novo('contador', { tenant_id: this.T, nome, whatsapp });
  }

  /** A equipe do protótipo com o novembro dela na Loja Centro: o ponto de cada um e a taxa do mês. */
  async novembro(o: { regra?: boolean } = {}): Promise<Cenario> {
    const c = await this.equipeDoPrototipo();
    for (const [quem, [dias, horas]] of Object.entries(NO_PONTO)) await this.bateu(c.gente[quem], this.centro, dias, horas);
    for (const [total, forma] of CONTAS) await this.conta(this.centro, total, forma);
    if (o.regra !== false) await this.regra(this.centro);
    return c;
  }
}

/** O WhatsApp da loja, de mentira: guarda o que sairia. Nada vai a ninguém. */
export class WhatsappDeMentira {
  saidas: { empresa: string; numero: string; arquivo: string; bytes: Buffer; texto: string; mime: string }[] = [];
  /** Como a rede falha no próximo envio. Nula: a mensagem sai. */
  falha: Error | null = null;
  /** Roda na hora do envio, antes de ele sair. */
  naHora: () => Promise<unknown> = async () => undefined;

  denovo(): void {
    this.saidas = [];
    this.falha = null;
    this.naHora = async () => undefined;
  }
  enviarDocumento = async (empresa: string, numero: string, base64: string, arquivo: string, texto: string, mime: string): Promise<{ ok: true }> => {
    await this.naHora();
    if (this.falha) throw this.falha;
    this.saidas.push({ empresa, numero, arquivo, bytes: Buffer.from(base64, 'base64'), texto, mime });
    return { ok: true };
  };
}

/** O fim de cada uma das que correram juntas: "feito", "repetido" ou o código da recusa, em ordem. */
export const comoAcabaram = (r: ReadonlyArray<PromiseSettledResult<{ repetido: boolean }>>): string[] =>
  r.map((x) => (x.status === 'fulfilled' ? (x.value.repetido ? 'repetido' : 'feito') : (x.reason as any).getResponse?.().code ?? (x.reason as any).message)).sort();
