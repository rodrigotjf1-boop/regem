import 'reflect-metadata';
import { conferirFormatoDoResumo } from './marketing-resumo-integracao.service';
import { avisoDoMarketing, LINK, resumoCompleto } from './marketing-resumo.teste-spec';
import { ROTAS_DA_PORTA } from './manifesto-integracao';
import {
  dataValida,
  hashDoResumo,
  instanteNormalizado,
  linkDoLiame,
  motivoDoTexto,
  origensDoLiame,
  problemasDoResumo,
} from './marketing-resumo.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O FORMATO DO RESUMO DO MARKETING (PC11a, mig 541) — sem banco: o DTO com TODOS os decoradores, conferido como a rota
// confere (o campo desconhecido é RECUSADO em qualquer nível, V100), e as regras que cruzam campos. Dados fictícios.


const AGORA = Date.parse('2026-11-30T15:00:00Z');

describe('resumo do marketing — o formato (todo campo com decorador; o desconhecido é recusado)', () => {
  it('o resumo da semana com os nove blocos vale; o aviso vale; a atualização do dia com um bloco só vale', async () => {
    expect(await conferirFormatoDoResumo(resumoCompleto())).toEqual([]);
    expect(await conferirFormatoDoResumo(avisoDoMarketing())).toEqual([]);
    const dia = { formato: 1, tipo: 'dia', referencia: '2026-11-27', periodo: { de: '2026-11-23', ate: '2026-11-27' }, gerado_em: '2026-11-28T10:00:00Z', blocos: { objetivo: { metrica: 'seguidores', meta: 150, realizado: 90, situacao: 'abaixo' } } };
    expect(await conferirFormatoDoResumo(dia)).toEqual([]);
  });

  it('dado de cliente, comentário ou Direct NÃO cabem: o campo fora do formato é recusado no topo e em qualquer bloco', async () => {
    const casos: [string, (r: any) => void][] = [
      ['cliente no topo', (r) => (r.cliente = { nome: 'Fulano', telefone: '21999998888' })],
      ['comentários com texto no desempenho', (r) => (r.blocos.desempenho.comentarios_texto = ['adorei!'])],
      ['Direct no bloco de avisos', (r) => (r.blocos.avisos.itens[0].direct = 'oi, quero pedir')],
      ['token no plano', (r) => (r.blocos.plano.token = 'rgm_it_abc')],
      ['bloco desconhecido', (r) => (r.blocos.clientes = { lista: [] })],
      ['campo a mais no post', (r) => (r.blocos.desempenho.melhores[0].legenda = 'Promo!')],
    ];
    for (const [nome, mudar] of casos) {
      const r = resumoCompleto();
      mudar(r);
      const erros = await conferirFormatoDoResumo(r);
      expect([nome, erros.length > 0]).toEqual([nome, true]);
    }
  });

  it('o texto livre não leva telefone, documento, e-mail, @ de perfil, endereço da internet nem chave', async () => {
    for (const texto of [
      'Ligue para (21) 99999-8888',
      'CPF 123.456.789-09',
      'mande para fulano@exemplo.com',
      'o @cliente.fulano comentou',
      'veja https://instagram.com/p/abc',
      'token rgm_it_abcdefghijklmnop',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc',
      'abcdefghijklmnopqrstuvwxyz0123456789ABCD',
    ]) {
      const r = resumoCompleto();
      r.blocos.sugestoes.itens[0].texto = texto;
      expect([texto, (await conferirFormatoDoResumo(r)).length > 0]).toEqual([texto, true]);
    }
    // Controle: números de verdade do marketing passam (dinheiro, datas dd/mm, porcentagem).
    expect(motivoDoTexto('R$ 1.234.567,00 em 23/11 a 29/11, 9% abaixo, 3.009 contra 814', 200)).toBeNull();
    expect(motivoDoTexto('x'.repeat(201), 200)).toBe('pode ter até 200 caracteres');
    expect(motivoDoTexto('linha\nquebrada', 200)).toMatch(/quebra de linha/);
    // O separador de linha e o de parágrafo do Unicode e um controle C1, pelo número (LIC-306: nunca o escape escrito).
    for (const n of [0x2028, 0x2029, 0x85, 0x7f]) expect(motivoDoTexto(`a${String.fromCharCode(n)}b`, 200)).toMatch(/quebra de linha/);
  });

  it('link só do endereço do Liame: o do Instagram, http, com usuário e senha ou de outro endereço são recusados', async () => {
    for (const link of ['https://www.instagram.com/p/abc', 'http://app.agencialiame.com/x', 'https://user:senha@app.agencialiame.com/x', 'https://app.agencialiame.com.evil.test/x', 'javascript:alert(1)']) {
      const r = resumoCompleto();
      r.blocos.plano.link = link;
      expect([link, (await conferirFormatoDoResumo(r)).some((e) => /link só do endereço do Liame/.test(e))]).toEqual([link, true]);
    }
    expect(linkDoLiame(LINK)).toBe(true);
    // A distribuição troca a lista pela variável (teste, desenvolvimento): origens https sem caminho; torta → o padrão.
    expect(origensDoLiame({ INTEGRACAO_LIAME_LINKS: 'https://liame.teste, http://x.teste, https://y.teste/caminho' })).toEqual(['https://liame.teste']);
    expect(origensDoLiame({ INTEGRACAO_LIAME_LINKS: 'lixo' })).toEqual(['https://app.agencialiame.com']);
    expect(linkDoLiame('https://liame.teste/agenda', origensDoLiame({ INTEGRACAO_LIAME_LINKS: 'https://liame.teste' }))).toBe(true);
  });

  it('número é número: texto no lugar de contagem, fração em contagem, negativo e NaN são recusados (sem conversão)', async () => {
    const casos: [string, (r: any) => void][] = [
      ['texto em contagem', (r) => (r.blocos.vendas.pedidos = '14')],
      ['fração em contagem', (r) => (r.blocos.vendas.pedidos = 1.5)],
      ['negativo em dinheiro', (r) => (r.blocos.vendas.receita_centavos = -1)],
      ['data que não existe', (r) => (r.blocos.plano.fim = '2026-02-30')],
      ['instante sem fuso', (r) => (r.gerado_em = '2026-11-30T10:00:00')],
      ['formato de post desconhecido', (r) => (r.blocos.plano.formatos[0].formato = 'live')],
      ['lista grande demais', (r) => (r.blocos.desempenho.melhores = Array.from({ length: 4 }, () => r.blocos.desempenho.melhores[0]))],
      ['bloco que não é objeto', (r) => (r.blocos.plano = 'tudo certo')],
    ];
    for (const [nome, mudar] of casos) {
      const r = resumoCompleto();
      mudar(r);
      expect([nome, (await conferirFormatoDoResumo(r)).length > 0]).toEqual([nome, true]);
    }
  });

  // PC11b (o achado da PC10 do Liame): o que o Liame ainda não mede vai null — "não medido", nunca zero (V117). Sem a regra, o
  // bloco B e o E não saíam (o formato exigia o número) e a campanha de alcance ficava fora da lista do D.
  it('o que o Liame ainda não mede vai null e vale: seguidores e visitas (B), o realizado da meta (E), pedidos e receita da campanha (D)', async () => {
    const r = resumoCompleto();
    r.blocos.desempenho.seguidores_ganhos = null;
    r.blocos.desempenho.visitas_perfil = null;
    r.blocos.objetivo.realizado = null;
    r.blocos.campanhas.itens[0].pedidos = null;
    r.blocos.campanhas.itens[0].receita_centavos = null;
    expect(await conferirFormatoDoResumo(r)).toEqual([]);
    // Ausente vale como null (não medido); o número de antes continua valendo (mudança aditiva).
    const semOsCampos = resumoCompleto();
    delete semOsCampos.blocos.desempenho.seguidores_ganhos;
    delete semOsCampos.blocos.objetivo.realizado;
    expect(await conferirFormatoDoResumo(semOsCampos)).toEqual([]);
    expect(await conferirFormatoDoResumo(resumoCompleto())).toEqual([]);
    // O resto continua obrigatório e número de verdade: null onde a medida existe sempre é recusado.
    for (const [nome, mudar] of [
      ['o alcance do formato', (x: any) => (x.blocos.desempenho.formatos[0].alcance = null)],
      ['a meta', (x: any) => (x.blocos.objetivo.meta = null)],
      ['a verba gasta da campanha', (x: any) => (x.blocos.campanhas.itens[0].verba_gasta_centavos = null)],
      ['os pedidos pelo link (C)', (x: any) => (x.blocos.vendas.pedidos = null)],
      ['texto no lugar do não medido', (x: any) => (x.blocos.desempenho.seguidores_ganhos = 'não medido')],
    ] as [string, (x: any) => void][]) {
      const x = resumoCompleto();
      mudar(x);
      expect([nome, (await conferirFormatoDoResumo(x)).length > 0]).toEqual([nome, true]);
    }
  });

  it('chave que mexe no protótipo do objeto e aninhamento fora do formato são recusados antes de conferir', async () => {
    const r = JSON.parse('{"formato":1,"tipo":"semana","__proto__":{"x":1}}');
    expect(await conferirFormatoDoResumo(r)).toEqual(['o campo "__proto__" não existe no formato']);
    let fundo: any = {};
    const topo = fundo;
    for (let i = 0; i < 20; i++) fundo = fundo.a = {};
    expect(await conferirFormatoDoResumo(topo)).toEqual(['o corpo está aninhado demais']);
    expect(await conferirFormatoDoResumo([1, 2])).toEqual(['o corpo precisa ser um objeto JSON']);
  });
});

describe('resumo do marketing — as regras entre campos', () => {
  const regras = (c: any) => problemasDoResumo(c, instanteNormalizado(c.gerado_em) as string, AGORA);

  it('a semana tem 7 dias e a referência é o primeiro; o dia vai de 1 a 7 dias e a referência é o último', () => {
    expect(regras(resumoCompleto())).toEqual([]);
    expect(regras({ ...resumoCompleto(), periodo: { de: '2026-11-23', ate: '2026-11-28' } })).toContain('periodo da semana: 7 dias (ate = de + 6)');
    expect(regras({ ...resumoCompleto(), referencia: '2026-11-29' })).toContain('referencia do tipo semana: o primeiro dia (periodo.de)');
    const dia = { tipo: 'dia', referencia: '2026-11-27', periodo: { de: '2026-11-23', ate: '2026-11-27' }, blocos: { objetivo: {} }, gerado_em: '2026-11-28T10:00:00Z' };
    expect(regras(dia)).toEqual([]);
    expect(regras({ ...dia, referencia: '2026-11-23' })).toContain('referencia do tipo dia: o último dia (periodo.ate)');
    expect(regras({ ...dia, periodo: { de: '2026-11-13', ate: '2026-11-27' } })).toContain('periodo da atualização do dia: de 1 a 7 dias');
    expect(regras({ ...dia, blocos: {} })).toContain('o tipo dia precisa de ao menos um bloco');
    expect(regras({ ...dia, periodo: null })).toContain('o tipo dia precisa do periodo');
  });

  it('o aviso: a chave na referência, sem período nem blocos; a semana não leva o campo aviso', () => {
    expect(regras(avisoDoMarketing())).toEqual([]);
    expect(regras(avisoDoMarketing({ periodo: { de: '2026-11-23', ate: '2026-11-29' } }))).toContain('o aviso não leva periodo');
    expect(regras(avisoDoMarketing({ blocos: { plano: {} } }))).toContain('o aviso não leva blocos (o aviso vai em "aviso")');
    expect(regras(avisoDoMarketing({ aviso: null }))).toContain('o tipo aviso precisa do campo aviso');
    expect(regras({ ...resumoCompleto(), aviso: avisoDoMarketing().aviso })).toContain('o tipo semana não leva o campo aviso (os avisos do resumo vão em blocos.avisos)');
  });

  it('a hora de geração: até 5 minutos à frente do relógio do Regem; com mais de 13 meses, recusada', () => {
    expect(regras({ ...avisoDoMarketing(), gerado_em: '2026-11-30T15:04:00Z' })).toEqual([]);
    expect(regras({ ...avisoDoMarketing(), gerado_em: '2026-11-30T15:06:00Z' })).toContain('gerado_em no futuro (mais de 5 minutos à frente do relógio do Regem)');
    expect(regras({ ...avisoDoMarketing(), gerado_em: '2025-10-29T15:00:00Z' })).toContain('gerado_em com mais de 13 meses (o Regem não guarda)');
  });

  it('o resumo do corpo não depende da ordem das chaves; muda com qualquer número', () => {
    const a = resumoCompleto();
    const b = JSON.parse(JSON.stringify(a, Object.keys(a).reverse()));
    const invertido = { gerado_em: a.gerado_em, blocos: a.blocos, periodo: a.periodo, referencia: a.referencia, tipo: a.tipo, formato: a.formato };
    expect(hashDoResumo(invertido)).toBe(hashDoResumo(a));
    expect(b).toBeDefined();
    const outro = resumoCompleto();
    outro.blocos.vendas.pedidos = 15;
    expect(hashDoResumo(outro)).not.toBe(hashDoResumo(a));
  });

  it('o exemplo do manifesto (o contrato que a PC10 do Liame lê) passa no formato e nas regras', async () => {
    const rota = ROTAS_DA_PORTA.find((r) => r.metodo === 'POST' && r.caminho.endsWith('/marketing/resumo'));
    expect(rota).toMatchObject({ permissao: 'marketing.resumo.enviar', escrita: 'substituicao' });
    expect(await conferirFormatoDoResumo(rota?.exemploPedido)).toEqual([]);
    expect(regras(rota?.exemploPedido)).toEqual([]);
  });

  it('datas e instantes', () => {
    expect(dataValida('2028-02-29')).toBe(true);
    expect(dataValida('2026-02-29')).toBe(false);
    expect(instanteNormalizado('2026-11-30T10:00:00-03:00')).toBe('2026-11-30T13:00:00.000000Z');
    expect(instanteNormalizado('ontem')).toBeNull();
  });
});
