import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { CANCELADO_PELO_CLIENTE } from '../../../common/cancelamento-pelo-cliente';
import { dataNoFuso, somarDias } from '../../../common/data';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { FiscalService } from '../../fiscal/fiscal.service';
import { AplicativosPeloMisterService } from '../../lojas-nos-aplicativos/aplicativos-pelo-mister.service';
import { MisterNumeroService } from '../mister-numero.service';
import { MisterPropostasService } from '../mister-propostas.service';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { batizar, DUAS_LOJAS, pelaPorta } from '../respostas-pg.teste-spec';
import { AutorizacoesBoletoService } from './boleto.service';
import {
  comPin, dar, desligarONumero, impressoraParou, impressoraVoltou, liameLigado, ligarONumero, lojaPronta, naPorta, notaSemResposta, PIN, planoAcabando, porForaDaGuarda, produtoVoltou, type LojaPronta, type Portas,
} from './semente.teste-spec';
import { AutorizacoesSozinhoService } from './sozinho.service';
import { AutorizacoesUsoService } from './uso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS DO ROTEIRO DE TELA `mister-autorizacoes.mjs`: o que as rotas devolvem num banco de verdade, com nomes inventados e legíveis. Com
// GRAVAR_RESPOSTAS=1 grava; sem isso, reprova se um campo mudou de um lado só (V47). Para gravar: `autorizacoes-pg.spec` com `-t "respostas do roteiro"`.

/** O "O que já sai sozinho" é lido num dia parado: quinta, 20/05/2027, meio-dia em São Paulo. */
const QUINTA = new Date('2027-05-20T15:00:00Z');

export function provaDasRespostas(bancada: () => Bancada): void {
  describe('respostas do roteiro: as autorizações', () => {
    let b: Bancada;
    let p: Portas;
    let guardar: ReturnType<typeof respostasDoRoteiro>;
    let sefaz: string;
    let hoje = dataNoFuso(new Date());

    beforeAll(async () => {
      b = bancada();
      p = naPorta(b);
      guardar = respostasDoRoteiro('mister-autorizacoes-respostas.json');
      await ligarONumero(b);
    });
    afterAll(() => desligarONumero(b));
    beforeEach(() => {
      hoje = dataNoFuso(new Date());
      sefaz = 'autorizada';
      jest.spyOn(b.peca(FiscalService), 'consultarNota').mockImplementation(async (_t: string, id: string) =>
        (await b.q('update nota_fiscal set status = $2, consultada_em = clock_timestamp(), tentativas_consulta = tentativas_consulta + 1 where id = $1 returning status, numero, motivo', [id, sefaz]))[0]);
      jest.spyOn(b.peca(AplicativosPeloMisterService), 'fazer').mockImplementation(async (_u: AuthUser, d: any) => {
        await b.q(`update aplicativo_achado set situacao = 'resolvido', resolvido_em = now() where id = any($1::uuid[])`, [d.ids]);
        return { como: 'feito', texto: 'À venda nos dois aplicativos.' };
      });
      jest.spyOn(b.peca(MisterNumeroService), 'enviar').mockResolvedValue({ wamid: null });
    });
    afterEach(() => jest.restoreAllMocks());

    const volta = (c: CasaDeTeste) => b.peca(AutorizacoesUsoService).volta([c.tenantId], null);
    const recusa = async (nome: string, fazer: () => Promise<unknown>) => {
      const e = await fazer().then(() => null, (x) => x);
      if (typeof e?.getResponse !== 'function') throw e ?? new Error(`${nome}: não recusou`);
      guardar(`recusa · ${nome}`, pelaPorta(e));
    };
    /** Reiniciou, e a impressora voltou a responder. */
    async function reiniciou(c: CasaDeTeste, l: LojaPronta): Promise<void> {
      const parou = await impressoraParou(b, c, l);
      await volta(c);
      await b.q(`update edge_comando set status = 'executado', resultado = 'ok', executado_em = clock_timestamp() where tenant_id = $1 and status = 'pendente'`, [c.tenantId]);
      await impressoraVoltou(b, parou.id);
      await b.peca(MisterPropostasService).conferir();
    }

    it('a tela, as gavetas, a frase e cada decisão', async () => {
      const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS);
      const ana = casa.presidente;
      const [centro, vila] = [await lojaPronta(b, casa, 0), await lojaPronta(b, casa, 1)];
      const carlos = await b.pessoa(casa, 'gerente', { loja: vila.id, nome: 'Carlos Lima' });
      await b.inserir('integracao', { tenant_id: casa.tenantId, unidade_id: vila.id, canal: '99food', ativo: true });
      const tela = async (nome: string, u: AuthUser = ana) => guardar(`tela · ${nome}`, await p.tela(u));
      const gaveta = async (nome: string, id: string, u: AuthUser = ana) => guardar(`gaveta · ${nome}`, await p.gaveta(u, id));

      await tela('sem o PIN');
      await comPin(b, ana);
      await tela('nenhuma ainda');
      await tela('nenhuma ainda, gerente', carlos);
      guardar('dar · primeira', await p.dar(ana));

      // O que cada uma já viveu.
      const impressao = await dar(p, ana, { tipo: 'impressao', lojas: [centro.id], limite: 5 });
      for (let i = 0; i < 3; i++) await reiniciou(casa, centro);
      const doCentro = await dar(p, ana, { tipo: 'nota', lojas: [centro.id], limite: 10 });
      sefaz = 'pendente';
      await notaSemResposta(b, casa, centro.id, { min: 70 });
      await notaSemResposta(b, casa, centro.id, { min: 60 });
      await volta(casa);
      sefaz = 'autorizada';
      await dar(p, ana, { tipo: 'nota', lojas: [vila.id], limite: 20 });
      await notaSemResposta(b, casa, vila.id);
      const religar = await dar(p, ana, { tipo: 'religar', lojas: [vila.id], limite: 5 });
      await produtoVoltou(b, casa, vila.id);
      await volta(casa);
      await porForaDaGuarda(b, `de = de - 87, ate = ate - 87 where id = '${religar.id}'`);
      await planoAcabando(b, casa, centro.id, await liameLigado(b, casa, centro.id), 6);
      const plano = await dar(p, ana, { tipo: 'plano', lojas: [centro.id], limite: 1 });
      const deTeste = await dar(p, ana, { tipo: 'teste', lojas: [vila.id], limite: 3 });
      await p.parar(carlos, deTeste.id, { motivo: 'A bobina está no fim' });
      const venceu = await dar(p, ana, { tipo: 'impressao', lojas: [vila.id], limite: 2 });
      await porForaDaGuarda(b, `de = de - 100, ate = ate - 100 where id = '${venceu.id}'`);
      // O gerente pediu uma, e a pessoa aprovou outra seis vezes seguidas.
      await p.pedir(carlos, { tipo: 'impressao', porque: 'Ela para toda sexta à noite' });
      for (let i = 0; i < 6; i++) {
        const quando = new Date(Date.now() - (i + 1) * 9 * 3_600_000);
        await b.inserir('mister_proposta', {
          tenant_id: casa.tenantId, unidade_id: centro.id, aviso_id: randomUUID(), procedimento: 'imprimir_teste', parametros: JSON.stringify({ impressoraId: centro.impressoras[i % 2].id }), nivel: 'botao', situacao: 'feita',
          autorizada_por: ana.colaboradorId, respondida_em: quando, vence_em: quando, concluida_em: quando,
        });
      }

      await tela('presidente');
      await tela('gerente', carlos);
      await gaveta('valendo', impressao.id);
      await gaveta('parou sozinha', doCentro.id);
      await gaveta('acaba logo', religar.id);
      await gaveta('a próxima vez', plano.id);
      await gaveta('parada', deTeste.id);
      await gaveta('venceu', venceu.id);
      await gaveta('gerente, acaba logo', religar.id, carlos);
      await gaveta('gerente, parada', deTeste.id, carlos);
      guardar('dar · presidente', await p.dar(ana));
      guardar('dar · gerente', await p.dar(carlos));

      // A frase de cada escolha que o roteiro faz.
      const nova = (o: { tipo?: string; lojas: string[]; limite: number; dias: number }) => ({ acao: 'nova', tipo: 'teste', ...o });
      const lerFrase = (q: Record<string, any>) => p.frase(ana, Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)])));
      const nasDuas = [centro.id, vila.id];
      const vista = async (id: string) => ({ autorizacaoId: id, versao: ((await p.gaveta(ana, id)) as any).versao });
      const DITAS = [
        ['nova, nas duas', nova({ lojas: nasDuas, limite: 3, dias: 90 })], ['nova, nas duas, até 5', nova({ lojas: nasDuas, limite: 5, dias: 90 })], ['nova, nas duas, até 5 por 30 dias', nova({ lojas: nasDuas, limite: 5, dias: 30 })],
        ['nova, numa loja', nova({ lojas: [centro.id], limite: 3, dias: 90 })], ['a que o gerente pediu', nova({ tipo: 'impressao', lojas: [vila.id], limite: 2, dias: 90 })],
        ['mudar', { acao: 'mudar', ...(await vista(impressao.id)), limite: 5, dias: 90 }], ['mudar para 2', { acao: 'mudar', ...(await vista(impressao.id)), limite: 2, dias: 90 }],
        ['renovar', { acao: 'renovar', ...(await vista(religar.id)) }], ['voltar', { acao: 'voltar', ...(await vista(doCentro.id)) }],
      ] as const;
      const frases = new Map<string, any>();
      for (const [nome, q] of DITAS) {
        const lida: any = await lerFrase(q as any);
        frases.set(nome, lida);
        guardar(`frase · ${nome}`, lida);
      }

      // As recusas que a tela resolve sem sair do lugar.
      const primeira = { ...nova({ lojas: nasDuas, limite: 3, dias: 90 }) };
      const assinar = (corpo: object, nome: string, pin = PIN) => p.assinar(ana, { id: randomUUID(), ...corpo, marca: frases.get(nome).marca, pin });
      await recusa('PIN errado', () => assinar(primeira, 'nova, nas duas', '000001'));
      await recusa('a frase mudou', () => assinar(primeira, 'nova, nas duas, até 5'));
      await recusa('já é outra', () => p.assinar(ana, { id: randomUUID(), acao: 'renovar', autorizacaoId: religar.id, versao: 99, marca: frases.get('renovar').marca, pin: PIN }));

      const usos = await b.q('select id, tipo from mister_autorizacao_uso where tenant_id = $1 order by ordem', [casa.tenantId]);
      const uso = (tipo: string) => usos.find((u) => u.tipo === tipo)!.id;
      guardar('feito · não era para fazer', await p.naoEra(ana, uso('religar'), { porque: 'nao_queria' }));
      guardar('feito · não desta vez', await p.naoDestaVez(ana, plano.id));
      guardar('feito · agora não', await p.agoraNao(ana, { de: 'mister', tipo: 'teste', loja: centro.id, quando: 'depois' }));
      guardar('feito · agora não, ao gerente', await p.agoraNao(ana, { de: 'gerente', tipo: 'impressao', loja: vila.id, quando: 'depois' }));
      guardar('feito · o gerente pediu', await p.pedir(carlos, { tipo: 'teste', porque: '' }));
      guardar('feito · assinou', await assinar(primeira, 'nova, nas duas'));
      const mudou: any = await assinar(DITAS[6][1], 'mudar para 2');
      guardar('feito · mudou o limite', mudou);
      await gaveta('mudou o limite', mudou.id);
      guardar('feito · renovou', await assinar(DITAS[7][1], 'renovar'));
      await tela('depois das decisões');
      guardar('feito · parou uma', await p.parar(ana, mudou.id, { motivo: 'Vou trocar a impressora' }));
      await tela('parou uma');
      await gaveta('parou uma', mudou.id);
      guardar('feito · parou todas', await p.pararTodas(ana, {}));
      await tela('todas paradas');
      guardar('ajustes · presidente', await p.ajustes(ana));
      guardar('ajustes · gerente', await p.ajustes(carlos));
      guardar('ajustes · salvos', await p.salvarAjustes(ana, { contar: 'os_dois', diasNova: 60 }));
    }, 240_000);

    it('o boleto por foto: a frase de quem já o usava, e os que entraram por ela', async () => {
      const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS);
      const ana = casa.presidente;
      const lojas = casa.lojas.map((l) => l.id);
      await comPin(b, ana);
      const vencimento = somarDias(hoje, 11);
      const boletos = b.peca(AutorizacoesBoletoService);
      /** O boleto que o Mister leu na foto, com o código e quem recebe já conferidos. */
      const foto = (beneficiario: string, centavos: number, mais: Record<string, unknown> = {}) =>
        b.inserir('mister_documento', { tenant_id: casa.tenantId, unidade_id: lojas[0], colaborador_id: ana.colaboradorId, tipo: 'boleto', situacao: 'confirmar', motivo: 'sem_autorizacao', valor_centavos: centavos, vencimento, beneficiario, ...mais });
      const manda = async (beneficiario: string, centavos: number) => {
        const d = await foto(beneficiario, centavos);
        const r = await boletos.podeEntrar({ documentoId: d.id, tenantId: casa.tenantId, unidadeId: lojas[0], colaboradorId: ana.colaboradorId, centavos, vencimento, beneficiario, encaminhada: false });
        if (r.entra && r.usoId) await boletos.terminou(casa.tenantId, r.usoId, 'entrou', vencimento);
        return r.entra;
      };
      // Já entrava sozinho antes de as autorizações existirem.
      for (const [quem, centavos] of [['Embalagens Exemplo', 43_820], ['Hortifruti Exemplo', 62_000]] as const) await foto(quem, centavos, { situacao: 'lancado', motivo: 'sozinho', titulo_id: randomUUID() });
      await volta(casa);
      guardar('tela · o boleto espera', await p.tela(ana));
      guardar('dar · o boleto espera', await p.dar(ana));
      const ler = (nome: string, q: Record<string, unknown>) => p.frase(ana, Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)]))).then((f) => (guardar(`frase · ${nome}`, f), f));
      const doBoleto = { acao: 'nova', tipo: 'boleto', lojas, limite: 10, valor: 200_000, dias: 90 };
      await ler('boleto', doBoleto);
      await ler('boleto, até R$ 500 cada', { ...doBoleto, valor: 50_000 });
      guardar('feito · agora não, ao boleto', await p.agoraNao(ana, { de: 'mister', tipo: 'boleto', quando: 'depois' }));

      const { id } = await dar(p, ana, { tipo: 'boleto', lojas, limite: 10, valor: 200_000 });
      expect([await manda('Distribuidora Exemplo', 128_490), await manda('Embalagens Exemplo', 43_820), await manda('Frigorífico Exemplo', 264_000)]).toEqual([true, true, false]);
      guardar('tela · o boleto vale', await p.tela(ana));
      const gaveta: any = await p.gaveta(ana, id);
      guardar('gaveta · boleto', gaveta);
      await ler('boleto, mudar o valor', { acao: 'mudar', autorizacaoId: id, versao: gaveta.versao, limite: 10, valor: 50_000, dias: 90 });
      await ler('boleto, mudar', { acao: 'mudar', autorizacaoId: id, versao: gaveta.versao, limite: 10, valor: 200_000, dias: 90 });
      guardar('sozinho · com o boleto', await p.sozinho(ana));
    }, 120_000);

    it('o que já sai sozinho', async () => {
      const antes = process.env.ATENDENTE_NO_REGEM;
      process.env.ATENDENTE_NO_REGEM = 'todas';
      try {
        const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS);
        const [centro, vila] = casa.lojas.map((l) => l.id);
        const carlos = await b.pessoa(casa, 'gerente', { loja: centro, nome: 'Carlos Lima' });
        const guardarTela = async (nome: string, u: AuthUser) => guardar(`sozinho · ${nome}`, await b.peca(AutorizacoesSozinhoService).daTela(u, QUINTA));
        const CEDO = '2027-05-20T12:00:00Z';
        const ONTEM = '2027-05-19T18:00:00Z';
        const t = { tenant_id: casa.tenantId };
        const pedido = (loja: string, o: Record<string, unknown>) => b.inserir('pedido_externo', { ...t, unidade_id: loja, canal: 'cardapio', external_id: randomUUID(), criado_em: ONTEM, ...o });
        await guardarTela('quase nada', casa.presidente);

        await b.inserir('robo_config', { ...t, cancela_por_dia: 3, devolve_item_pix: true, conferir_entrega: true, aviso_atraso: false });
        for (const [loja, em, voltou] of [[centro, CEDO, '42.90'], [centro, CEDO, '31.00'], [centro, CEDO, null], [vila, ONTEM, '1250.00']] as const) {
          const ped = await pedido(loja, { status: 'cancelado', cancelado_em: em, motivo_cancelamento: `${CANCELADO_PELO_CLIENTE}: demorou` });
          if (voltou) await b.inserir('pedido_estorno', { ...t, pedido_id: ped.id, provedor: 'mercadopago', valor: voltou, situacao: 'feito', feito_em: em });
        }
        const trocado = await pedido(centro, { status: 'confirmado' });
        const id = randomUUID();
        await b.inserir('pedido_alteracao', { id, ...t, unidade_id: centro, pedido_id: trocado.id, origem: 'robo', situacao: 'aplicada', pedido: JSON.stringify({ devolverNoPix: 1200 }), created_at: ONTEM, updated_at: ONTEM });
        await b.inserir('pedido_devolucao_pix', { id, ...t, unidade_id: centro, pedido_id: trocado.id, descricao: 'Refrigerante', valor: '12.00', provedor: 'mercadopago', situacao: 'feito', feito_em: ONTEM });
        for (const acao of ['confirmado', 'saiu_entrega', 'entregue', 'conferir_entrega', 'atrasado'])
          await b.inserir('pedido_envio', { ...t, unidade_id: centro, pedido_id: trocado.id, destino: 'cliente_whatsapp', acao, resultado: 'enviado', criado_em: acao === 'atrasado' ? ONTEM : CEDO });
        await b.inserir('relacionamento_config', { ...t, max_por_dia: 50, cashback_ativo: true });
        for (const loja of [centro, vila, vila])
          await b.inserir('relacionamento_envio', {
            ...t, unidade_id: loja, tipo: 'cashback', chave_telefone: randomUUID().slice(0, 8), referencia: randomUUID(), telefone: '11900000000', dia: '2027-05-20', status: 'enviado', enviado_em: CEDO,
          });
        await guardarTela('presidente', casa.presidente);
        await guardarTela('gerente', carlos);
      } finally {
        if (antes === undefined) delete process.env.ATENDENTE_NO_REGEM;
        else process.env.ATENDENTE_NO_REGEM = antes;
      }
    }, 120_000);
  });
}
