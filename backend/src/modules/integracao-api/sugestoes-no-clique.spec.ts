import { ESCOPO_DAS_SUGESTOES } from '../../common/sugestoes-de-fora';
import { conferirProposta } from '../../dms/integracao-dms';
import { CATALOGO_DE_FORA, SISTEMAS_DE_FORA } from '../mister/de-fora/catalogo';
import { APLICATIVOS_DO_CLIQUE, conferirPedido, type AplicativoDoClique } from './autorizacao-clique.regras';
import { montarTela, textoGuardado, type EntradaDaTela } from './autorizacao-clique.tela';
import { avisarAutorizacaoPorClique } from './aviso-ligacao';
import { ROTAS_DA_PORTA } from './manifesto-integracao';
import { comOsAvisosAoMister } from './sugestoes-no-clique';

// OS AVISOS AO MISTER NO CLIQUE (mig 671, AG5): a permissão opcional dos quatro sistemas, com a chave ligada e sem ela. Dados fictícios.

const CHAVE_DAS_SUGESTOES = 'SUGESTOES_DE_FORA';
const ID = ESCOPO_DAS_SUGESTOES;
const VOLTA = 'https://sistema.exemplo/integracoes/regem/volta';
const CLIENT = 'aplicativo-de-teste';
const DESDE = new Date('2026-12-01T15:00:00Z');
const hoje = (cliente: string): AplicativoDoClique => comOsAvisosAoMister(cliente, APLICATIVOS_DO_CLIQUE[cliente]);

const corpo = (scope: string) => ({
  response_type: 'code', redirect_uri: VOLTA, scope, state: 'estado-de-teste-1234567890',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256',
  conta_nome: 'Brasa no Sistema', conta_cnpj: '11.222.333/0001-00', conta_email: 'dono@sistema.exemplo',
});

const entrada = (cliente: string, mudar: Partial<EntradaDaTela> = {}): EntradaDaTela => {
  const app = hoje(cliente);
  return {
    cliente, app, dms: { empresa: 'DMS Exemplo Ltda', cnpj: '33444555000100' },
    pedido: {
      redirectUri: VOLTA, necessarias: app.necessarias, opcionais: app.opcionais,
      contaQuePede: { nome: 'Brasa no Sistema', cnpj: '11222333000100', email: 'dono@sistema.exemplo', marca: null },
    },
    empresa: { nome: 'Brasa Burger', cnpj: '11222333000100' },
    lojas: [{ id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] }],
    verFinanceiro: true,
    ...mudar,
  };
};

describe('os avisos ao Mister no clique', () => {
  const antes = process.env[CHAVE_DAS_SUGESTOES];
  beforeEach(() => {
    process.env[CHAVE_DAS_SUGESTOES] = '1';
  });
  afterAll(() => {
    if (antes === undefined) delete process.env[CHAVE_DAS_SUGESTOES];
    else process.env[CHAVE_DAS_SUGESTOES] = antes;
  });

  it('os quatro sistemas podem pedir, e só eles: opcional, com o motivo e o "sem ela"; a ficha de cada um não muda', () => {
    for (const cliente of Object.keys(APLICATIVOS_DO_CLIQUE)) {
      const daFicha = APLICATIVOS_DO_CLIQUE[cliente];
      const app = hoje(cliente);
      const pode = (SISTEMAS_DE_FORA as readonly string[]).includes(cliente);
      expect([cliente, app.opcionais.includes(ID)]).toEqual([cliente, pode]);
      expect([...daFicha.necessarias, ...daFicha.opcionais]).not.toContain(ID);
      expect(app.necessarias).toEqual(daFicha.necessarias);
      if (!pode) {
        expect(app).toBe(daFicha);
        continue;
      }
      expect(app.opcionais).toEqual([...daFicha.opcionais, ID]);
      expect(app.motivos[ID]).toMatch(/^Para o Mister avisar que /);
      expect(app.semElas[ID]).toMatch(/^Desligado: o Mister não /);
      // O que não se promete continua dito: as frases da ficha seguem, e a primeira ganha o "só conta".
      expect(app.naoPode.map((n) => n.rotulo)).toEqual([
        ...daFicha.naoPode.slice(0, -1).map((n) => n.rotulo), 'Falar pelo Mister', daFicha.naoPode[daFicha.naoPode.length - 1].rotulo,
      ]);
    }
  });

  it.each([...SISTEMAS_DE_FORA])('%s: o pedido aceita, e a tela mostra no grupo "envia", desligada, com o que vai e o que nunca vai', (cliente) => {
    const app = hoje(cliente);
    const p = conferirPedido(corpo([...app.necessarias, ID].join(' ')), app, CLIENT, [VOLTA]);
    expect(p).toMatchObject({ opcionais: [ID] });
    const t = montarTela(entrada(cliente));
    expect(t.envia.map((x) => x.id)).toEqual([ID]);
    expect(t.opcionais.map((x) => x.id)).not.toContain(ID);
    const a = t.envia[0];
    expect(a).toMatchObject({ rotulo: 'Avisos para o Mister', opcional: true, dadoPessoal: false, noBotao: false, oQueVai: { vai: expect.any(String), nuncaVai: expect.stringContaining('senha ou chave de acesso') } });
    expect(a.grava).toMatch(/só conta/);
    // Nasce desligada: o "Autorizar" sem a chave não a liga.
    const g = textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false });
    expect(g.envia.map((x) => [x.id, x.ligada])).toEqual([[ID, false]]);
    // Linguagem de dono: nada de palavra de técnico nem travessão no que é nosso.
    const nossos = [a.rotulo, a.frase, a.grava, a.semEla, a.oQueVai?.vai, a.oQueVai?.nuncaVai].join(' ');
    expect(nossos).not.toMatch(/token|API|webhook|payload|proposta|endpoint|—/i);
  });

  it.each(['orzuni', 'gogem', 'regemboard'])('%s: quem já está ligado recebe o pedido de mais uma permissão, com o botão que a nomeia', (cliente) => {
    const app = hoje(cliente);
    const loja = { ...entrada(cliente).lojas[0], conectadaDesde: DESDE, jaLiberado: [...APLICATIVOS_DO_CLIQUE[cliente].necessarias, ...APLICATIVOS_DO_CLIQUE[cliente].opcionais] };
    const t = montarTela(entrada(cliente, { lojas: [loja] }));
    expect(t.modo).toBe('mais');
    expect(t.novas.map((x) => [x.id, x.opcional, x.noBotao])).toEqual([[ID, true, true]]);
    expect(t.botoes).toEqual({ autorizar: 'Liberar os avisos ao Mister', cancelar: 'Agora não' });
    expect(t.abertura).toContain(`O ${app.nome} já lê a Brasa Centro desde 01/12/2026 e agora pede também para mandar ao Mister o que pede a sua decisão.`);
    expect(t.abertura).toContain('Se você disser não, ele continua com o que já tinha.');
  });

  it('o RegemCast, a empresa inteira: a empresa que já tem acesso vê a permissão na mesma tela', () => {
    const cast = APLICATIVOS_DO_CLIQUE.regemcast;
    const t = montarTela(entrada('regemcast', { daEmpresa: { desde: DESDE, jaLiberado: [...cast.necessarias] } }));
    expect(t.modo).not.toBe('mais');
    expect(t.envia.map((x) => x.id)).toEqual([ID]);
  });

  it('sem a chave: nenhum oferece; o pedido que a traz segue sem ela, e a permissão de outro continua recusada', () => {
    delete process.env[CHAVE_DAS_SUGESTOES];
    for (const cliente of SISTEMAS_DE_FORA) {
      const app = hoje(cliente);
      expect(app).toEqual({ ...APLICATIVOS_DO_CLIQUE[cliente], deixaDeLado: [ID] });
      const p: any = conferirPedido(corpo([...app.necessarias, ID].join(' ')), app, CLIENT, [VOLTA]);
      expect([...p.necessarias].sort()).toEqual([...app.necessarias].sort());
      expect(p.opcionais).toEqual([]);
      expect(montarTela(entrada(cliente)).envia).toEqual([]);
    }
    const orzuni = hoje('orzuni');
    expect(conferirPedido(corpo(`catalogo.ler ${ID}`), APLICATIVOS_DO_CLIQUE.liame, CLIENT, [VOLTA])).toMatchObject({ erro: expect.anything() });
    expect(conferirPedido(corpo([...orzuni.necessarias, 'marketing.resumo.enviar'].join(' ')), orzuni, CLIENT, [VOLTA])).toMatchObject({ erro: expect.anything() });
  });

  it('o e-mail da ligação nova e o da permissão a mais dizem que ele passou a mandar os avisos', async () => {
    const mandados: string[] = [];
    const fila = [
      [{ criado_em: '2026-12-21T13:20:00Z', conta_que_pede: { nome: 'Brasa Burger', cnpj: '11222333000100' }, opcionais_desligados: [], empresa: 'Brasa Burger', fuso: 'America/Sao_Paulo' }],
      [{ nome: 'Marta Lima', email: 'marta@brasa.exemplo' }],
    ];
    const necessarias = [...APLICATIVOS_DO_CLIQUE.orzuni.necessarias];
    await avisarAutorizacaoPorClique(
      { execute: async () => ({ rows: fila.shift() ?? [] }) } as any,
      {
        tenantId: '6f0c2a1e-4b7d-4e8a-9c3f-2d1e0b9a8c7d', cliente: 'orzuni', porNome: 'Paulo', autorizacaoId: '7d1f3a52-9c0e-4b6a-8f21-3e5d7c9b1a04',
        lojas: [
          { id: 'a', nome: 'Brasa Praia', escopos: [...necessarias, ID], antes: null },
          { id: 'b', nome: 'Brasa Centro', escopos: [...necessarias, ID], antes: necessarias },
        ],
      },
      (async (...c: any[]) => {
        mandados.push(c.slice(1).join('\n'));
        return true;
      }) as any,
    );
    expect(mandados).toHaveLength(2);
    for (const m of mandados) expect(m).toContain('O item só volta ao ar depois do seu toque.');
    expect(mandados.join('\n')).toContain('os avisos ao Mister');
    expect(mandados.join('\n')).toContain('quem decide é você');
  });

  it('o exemplo do manifesto é uma proposta que o catálogo aceita', () => {
    const rota = ROTAS_DA_PORTA.find((r) => r.caminho.endsWith('/mister/propostas'))!;
    const p: any = rota.exemploPedido;
    const r = conferirProposta(p, { produto: p.origem.produto, empresa: p.empresa, lojas: [p.loja], catalogo: CATALOGO_DE_FORA, agora: new Date('2026-12-21T22:41:00Z') } as any);
    expect(r).toMatchObject({ ok: true });
  });
});
