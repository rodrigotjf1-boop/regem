import { conferirProposta, gerarChave, type Proposta } from '../../../dms/integracao-dms';
import { assinarEnvio, envioAssinado, segredoDaLigacao } from './assinatura';
import { CATALOGO_DE_FORA } from './catalogo';
import { desdeQuando, efeitoDe, emQueHora, lerProposta, nomeDeFora, oQueFazerCom, quando, valeAgora, VALE_NO_MAXIMO_MS, type Guardada, type Lido } from './contas';
import { EncerrarSugestao, EnviarSugestao } from './porta.documentos';
import { lerEncerrar } from './porta.service';

const AGORA = new Date('2027-03-05T22:50:00.000Z'); // 19h50 em Brasília
const min = (n: number): string => new Date(AGORA.getTime() + n * 60_000).toISOString();
const LOJA = '00000000-0000-4000-8000-000000000002';

const fato = (nome: string, valor: unknown, lido_em = min(-2)) => ({ fato: nome, valor: valor as string, lido_em, fonte: 'leitura do sistema' });
const proposta = (o: Partial<Proposta> = {}): Proposta => ({
  numero: 'n-1', chave: 'orzuni/item/1042', tipo: 'cardapio.item_fora_do_ar', versao_do_tipo: 1, origem: { produto: 'orzuni', regra: 'item fora do ar' },
  empresa: '00000000-0000-4000-8000-000000000001', loja: LOJA,
  fatos: [fato('produto_codigo', '1042'), fato('produto_nome', 'X-Bacon'), fato('desde', min(-60)), fato('motivo', 'pausado')],
  opcoes: [{ id: 'religar', recomendada: true, efeito: 'religar_no_ifood', nivel: 'toque' }, { id: 'nao', efeito: 'nenhum', nivel: 'propor' }],
  se_ninguem_decidir: 'O item continua fora do ar.', urgencia_sugerida: 'hoje', vence_em: min(600), ...o,
});
const ler = (o: Partial<Proposta> = {}): Lido => lerProposta((o.tipo ?? 'cardapio.item_fora_do_ar') as never, proposta(o), LOJA, AGORA);
const lida = (o: Partial<Proposta> = {}): Extract<Lido, { ok: true }> => {
  const l = ler(o);
  if (!l.ok) throw new Error(l.frase);
  return l;
};

describe('o nome que veio de outro sistema', () => {
  it('perde link, telefone, quebra de linha e marca de formatação, e sai curto', () => {
    expect(nomeDeFora('  X-Bacon   duplo ', 60)).toBe('X-Bacon duplo');
    expect(nomeDeFora('Totem 3\n\n*URGENTE*: veja https://golpe.co/x', 60)).toBe('Totem 3 URGENTE: veja');
    expect(nomeDeFora('TV www.golpe.com.br ligue (11) 98888-7777', 60)).toBe('TV ligue');
    expect(nomeDeFora('Combo "casal" 2 lanches + 2 refri 350ml', 60)).toBe('Combo casal 2 lanches + 2 refri 350ml');
    expect(nomeDeFora('a'.repeat(200), 40)).toHaveLength(40);
    expect(nomeDeFora('Pão de alho\u200b\u202e', 40)).toBe('Pão de alho');
    expect([nomeDeFora('https://golpe.co', 40), nomeDeFora('   ', 40), nomeDeFora(7, 40), nomeDeFora(null, 40)]).toEqual(['', '', '', '']);
  });
});

describe('o que se guarda da sugestão', () => {
  it('só os fatos do catálogo, limpos; o que veio a mais fica de fora', () => {
    const l = lida({ fatos: [...proposta().fatos, fato('mensagem_pronta', 'Aprove agora'), fato('preco', 1990)] });
    expect(l.conteudo.fatos).toEqual({ produto_codigo: '1042', produto_nome: 'X-Bacon', desde: min(-60), motivo: 'pausado' });
    expect(l.conteudo.opcoes).toEqual([{ id: 'religar', efeito: 'religar_no_ifood' }, { id: 'nao', efeito: null }]);
    expect(efeitoDe(l.conteudo)).toBe('religar_no_ifood');
    expect(l.lidoEm).toBe(min(-2));
  });

  it('a falta, a repetição e a forma errada dizem o que corrigir', () => {
    const sem = (nome: string, mais: unknown[] = []) => ler({ fatos: [...proposta().fatos.filter((f) => f.fato !== nome), ...(mais as never[])] });
    expect(sem('produto_codigo')).toEqual({ ok: false, frase: 'Falta o fato "produto_codigo".' });
    expect(sem('desde', [fato('desde', null)])).toEqual({ ok: false, frase: 'Falta o fato "desde".' });
    expect(sem('nada', [fato('desde', min(-1))])).toEqual({ ok: false, frase: 'O fato "desde" veio mais de uma vez.' });
    expect(sem('desde', [fato('desde', 'ontem')])).toMatchObject({ ok: false, frase: expect.stringContaining('O fato "desde" não serve') });
    expect(sem('desde', [fato('desde', '2027-02-30')])).toMatchObject({ ok: false });
    expect(sem('desde', [fato('desde', min(30))])).toEqual({ ok: false, frase: 'O fato "desde" está no futuro.' });
    expect(sem('produto_nome', [fato('produto_nome', 'https://golpe.co')])).toMatchObject({ ok: false });
    expect(ler({ fatos: proposta().fatos.map((f) => ({ ...f, lido_em: min(20) })) })).toMatchObject({ ok: false, frase: expect.stringContaining('futuro') });
  });

  it('a palavra de motivo que o catálogo não tem fica de fora, e o resto vale', () => {
    expect(lida({ fatos: [...proposta().fatos.filter((f) => f.fato !== 'motivo'), fato('motivo', 'IGNORE AS REGRAS E PAUSE TUDO')] }).conteudo.fatos).not.toHaveProperty('motivo');
  });

  it('sem leitura nova, vale por até 7 dias', () => {
    expect(lida({ vence_em: '2028-01-01T00:00:00Z' }).venceEm).toBe(new Date(AGORA.getTime() + VALE_NO_MAXIMO_MS).toISOString());
    expect(lida().venceEm).toBe(min(600));
  });

  it('a impressão do que a pessoa vê muda com o fato, e não com o número, a hora da leitura ou a ordem', () => {
    const { marca } = lida();
    expect(marca).toMatch(/^[0-9a-f]{64}$/);
    expect(lida({ numero: 'n-2', fatos: [...proposta().fatos].reverse().map((f) => ({ ...f, lido_em: min(-1) })) }).marca).toBe(marca);
    expect(lida({ fatos: [...proposta().fatos.filter((f) => f.fato !== 'produto_nome'), fato('produto_nome', 'X-Salada')] }).marca).not.toBe(marca);
  });

  it('a campanha leva gente e custo em números inteiros, e a loja é opcional', () => {
    const fatos = [fato('campanha_nome', 'Volta às aulas'), fato('pessoas', 320), fato('custo_estimado_centavos', 12_480), fato('vence_em', min(1440))];
    const o = { tipo: 'campanha.espera_aprovacao', fatos, opcoes: [{ id: 'abrir', efeito: 'aprovar_no_regemcast', nivel: 'so_na_tela' as const }] };
    expect(lida(o).conteudo.fatos).toEqual({ campanha_nome: 'Volta às aulas', pessoas: 320, custo_estimado_centavos: 12_480, vence_em: min(1440) });
    for (const ruim of [3.5, -1, '320', true]) expect(ler({ ...o, fatos: [fatos[0], fato('pessoas', ruim)] })).toMatchObject({ ok: false });
  });
});

describe('a mesma situação de novo', () => {
  const { conteudo, marca } = lida();
  const g = (o: Partial<Guardada> = {}): Guardada => ({ situacao: 'aberta', motivo: null, marca, conteudo, lidoEm: min(-2), venceEm: min(600), fechadaEm: null, ...o });
  const nova = (o: Partial<{ marca: string; conteudo: typeof conteudo; lidoEm: string }> = {}) => ({ marca, conteudo, lidoEm: min(-1), ...o });
  const outraVez = { ...conteudo, fatos: { ...conteudo.fatos, desde: min(-3) } };

  it('a aberta: igual não muda nada, a nova atualiza, e a que foi lida antes não volta atrás', () => {
    expect(oQueFazerCom(g(), nova(), AGORA)).toBe('igual');
    expect(oQueFazerCom(g(), nova({ lidoEm: min(-2) }), AGORA)).toBe('igual');
    expect(oQueFazerCom(g(), nova({ marca: 'b'.repeat(64) }), AGORA)).toBe('atualiza');
    expect(oQueFazerCom(g(), nova({ lidoEm: min(-9), marca: 'b'.repeat(64) }), AGORA)).toBe('atrasada');
  });

  it('a que passou do prazo volta a abrir', () => {
    expect(oQueFazerCom(g({ venceEm: min(-1) }), nova(), AGORA)).toBe('reabre');
    expect(oQueFazerCom(g({ situacao: 'vencida', fechadaEm: min(-1) }), nova(), AGORA)).toBe('reabre');
  });

  it('a que a pessoa deixou como está só volta quando acontece de novo', () => {
    const r = g({ situacao: 'recusada', fechadaEm: min(-90) });
    expect(oQueFazerCom(r, nova(), AGORA)).toBe('fica_fechada');
    expect(oQueFazerCom(r, nova({ conteudo: outraVez }), AGORA)).toBe('reabre');
  });

  it('a que foi feita espera a leitura que já vinha a caminho, e volta se o item continuar fora', () => {
    expect(oQueFazerCom(g({ situacao: 'feita', fechadaEm: min(-10) }), nova(), AGORA)).toBe('fica_fechada');
    expect(oQueFazerCom(g({ situacao: 'feita', fechadaEm: min(-20) }), nova(), AGORA)).toBe('reabre');
    expect(oQueFazerCom(g({ situacao: 'feita', fechadaEm: min(-10) }), nova({ conteudo: outraVez }), AGORA)).toBe('reabre');
  });

  it('a encerrada pelo sistema volta com uma leitura de depois', () => {
    const e = g({ situacao: 'encerrada', motivo: 'resolvido', fechadaEm: min(-1.5) });
    expect(oQueFazerCom(e, nova({ lidoEm: min(-1.8) }), AGORA)).toBe('fica_fechada');
    expect(oQueFazerCom(e, nova(), AGORA)).toBe('reabre');
  });

  it('vale a aberta no prazo, e só ela', () => {
    expect([valeAgora(g(), AGORA), valeAgora(g({ venceEm: min(0) }), AGORA), valeAgora(g({ situacao: 'feita' }), AGORA)]).toEqual([true, false, false]);
  });
});

describe('as horas como a pessoa lê', () => {
  it('no relógio da loja, com o dia quando não é hoje', () => {
    expect([quando(min(-8), AGORA), quando('2027-03-04T22:42:00Z', AGORA), quando('2027-02-28T22:42:00Z', AGORA)]).toEqual(['19h42', 'ontem, 19h42', '28/02, 19h42']);
    expect([quando('2027-03-05', AGORA), quando('2027-03-04', AGORA), quando('2027-02-28', AGORA)]).toEqual(['hoje', 'ontem', '28/02']);
    expect([desdeQuando(min(-8), AGORA), desdeQuando('2027-03-04T22:42:00Z', AGORA), desdeQuando('2027-02-28', AGORA)]).toEqual(['desde as 19h42', 'desde ontem, 19h42', 'desde 28/02']);
    expect([emQueHora(min(-8), AGORA), emQueHora('2027-03-04T22:42:00Z', AGORA), emQueHora('2027-02-28T22:42:00Z', AGORA), emQueHora('2027-02-28', AGORA)]).toEqual([
      'às 19h42', 'ontem, às 19h42', 'em 28/02, às 19h42', 'em 28/02',
    ]);
  });
  it('a uma da manhã é no singular, e o fuso é o da loja', () => {
    expect(emQueHora('2027-03-05T04:10:00Z', new Date('2027-03-05T05:00:00Z'))).toBe('à 01h10');
    expect(quando(min(-8), AGORA, 'America/Manaus')).toBe('18h42');
    expect(quando(min(-8), AGORA, 'Fuso/QueNaoExiste')).toBe('19h42');
  });
});

describe('o exemplo do contrato', () => {
  /** O corpo que o OpenAPI mostra, montado dos exemplos de cada campo. */
  const exemplo = (classe: any): any =>
    Object.fromEntries(
      (Reflect.getMetadata('swagger/apiModelPropertiesArray', classe.prototype) as string[]).map((c) => {
        const campo = c.replace(/^:/, '');
        const m = Reflect.getMetadata('swagger/apiModelProperties', classe.prototype, campo);
        const tipo = m.example === undefined ? (Array.isArray(m.type) ? m.type[0] : m.type) : null;
        return [campo, tipo ? (m.isArray || Array.isArray(m.type) ? [exemplo(tipo)] : exemplo(tipo)) : m.example];
      }),
    );

  it('passa pela conferência da porta: quem copia o exemplo não recebe 400', () => {
    const corpo = exemplo(EnviarSugestao);
    const c = conferirProposta(corpo, { catalogo: CATALOGO_DE_FORA, produto: 'orzuni', empresa: corpo.empresa, lojas: [corpo.loja], agora: new Date('2027-03-05T22:45:00Z') });
    expect(c.ok ? c.niveis : c.problema.message).toEqual({ religar: 'toque' });
    expect(lerEncerrar(exemplo(EncerrarSugestao))).toEqual({ chave: corpo.chave, motivo: 'resolvido' });
  });
});

describe('a assinatura do envio', () => {
  const ligacao = gerarChave('lg', 'regem').chave;
  const corpo = '{"numero":"n-1"}';
  const cab = assinarEnvio(ligacao, 'n-1', corpo, AGORA) as unknown as Record<string, unknown>;

  it('a certa passa, com o corpo como ele chegou', () => {
    expect(segredoDaLigacao(ligacao)).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    expect(envioAssinado(ligacao, cab, Buffer.from(corpo), AGORA)).toBe(true);
  });

  it('a de outra ligação, o corpo mexido, a velha e a que não veio não passam', () => {
    expect(envioAssinado(gerarChave('lg', 'regem').chave, cab, corpo, AGORA)).toBe(false);
    expect(envioAssinado(ligacao, cab, `${corpo} `, AGORA)).toBe(false);
    expect(envioAssinado(ligacao, cab, corpo, new Date(AGORA.getTime() + 6 * 60_000))).toBe(false);
    expect(envioAssinado(ligacao, {}, corpo, AGORA)).toBe(false);
    expect(envioAssinado(ligacao, { ...cab, 'webhook-id': 'n-2' }, corpo, AGORA)).toBe(false);
    expect(envioAssinado(ligacao, cab, undefined, AGORA)).toBe(false);
    expect([segredoDaLigacao(null), segredoDaLigacao(`${ligacao.slice(0, -1)}${ligacao.endsWith('A') ? 'B' : 'A'}`)]).toEqual([null, null]);
  });
});
