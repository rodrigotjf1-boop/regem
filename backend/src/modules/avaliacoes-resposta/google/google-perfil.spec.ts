import { createHash } from 'node:crypto';
import { credencialDoGoogle, googleNoAr, googlePronto, voltaDoGoogle } from './google-config';
import { CLIENTE, GoogleDeMentira, PERMISSAO, RECUSA, SEGREDO } from './google-de-mentira.teste-spec';
import { doGoogle, GoogleRecusou, PerfilNoGoogle } from './google-perfil';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA COM O GOOGLE, contra o Google de mentira: o que se pede, o que se entende e em que palavras vira a recusa.

const PERFIL = 'accounts/11/locations/21';
const CHAVES = ['AVALIACOES_COM_RESPOSTA', 'GOOGLE_AVALIACOES', 'GOOGLE_AVALIACOES_CLIENT_ID', 'GOOGLE_AVALIACOES_CLIENT_SECRET', 'SEGREDOS_CHAVE', 'APP_URL', 'EDGE_MODE'];
const antes: Record<string, string | undefined> = {};
let g: GoogleDeMentira;
let p: PerfilNoGoogle;

beforeEach(() => {
  for (const k of CHAVES) antes[k] = process.env[k];
  delete process.env.EDGE_MODE;
  delete process.env.APP_URL;
  Object.assign(process.env, {
    AVALIACOES_COM_RESPOSTA: '1', GOOGLE_AVALIACOES: '1', GOOGLE_AVALIACOES_CLIENT_ID: CLIENTE, GOOGLE_AVALIACOES_CLIENT_SECRET: SEGREDO, SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64'),
  });
  g = new GoogleDeMentira();
  p = new PerfilNoGoogle();
  p.buscar = g.buscar;
});
afterEach(() => {
  for (const [k, v] of Object.entries(antes)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
const recusa = async (q: Promise<unknown>) => {
  const e: any = await q.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(GoogleRecusou);
  return e.motivo;
};

describe('a credencial da DMS', () => {
  it('sem as duas partes, ou sem a chave ligada, o Regem não fala com o Google', () => {
    expect([googlePronto(), googleNoAr()]).toEqual([true, true]);
    delete process.env.GOOGLE_AVALIACOES;
    expect([googlePronto(), googleNoAr()]).toEqual([true, false]);
    process.env.GOOGLE_AVALIACOES = '1';
    process.env.GOOGLE_AVALIACOES_CLIENT_SECRET = '  ';
    expect([credencialDoGoogle(), googlePronto(), googleNoAr()]).toEqual([null, false, false]);
    process.env.GOOGLE_AVALIACOES_CLIENT_SECRET = SEGREDO;
    delete process.env.AVALIACOES_COM_RESPOSTA;
    expect(googleNoAr()).toBe(false);
  });
  it('a volta é a página da tela, também com o endereço vazio na configuração', () => {
    expect(voltaDoGoogle({ APP_URL: '' } as any)).toBe('https://app.dmsregem.com/integracoes/google/volta');
    expect(voltaDoGoogle({ APP_URL: 'http://localhost:3000/' } as any)).toBe('http://localhost:3000/integracoes/google/volta');
  });
});

describe('a autorização', () => {
  it('a página pede só o Perfil da Empresa, com o PKCE, e não leva o segredo', () => {
    const u = new URL(p.pagina('estado', 'desafio'));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: CLIENTE, redirect_uri: 'https://app.dmsregem.com/integracoes/google/volta', response_type: 'code', scope: PERMISSAO, access_type: 'offline', prompt: 'consent',
      state: 'estado', code_challenge: 'desafio', code_challenge_method: 'S256',
    });
    expect(u.href).not.toContain(SEGREDO);
  });
  it('troca o código com o verificador, e só guarda o acesso que veio com a permissão', async () => {
    g.desafio = createHash('sha256').update('verificador', 'ascii').digest('base64url');
    expect(await p.trocarCodigo('codigo-bom', 'verificador')).toEqual({ renovacao: 'renovacao-de-mentira', acesso: 'acesso-de-uma-hora' });
    expect(await recusa(p.trocarCodigo('codigo-bom', 'outro'))).toBe('acesso');
    g.escopo = 'openid email';
    await expect(p.trocarCodigo('codigo-bom', 'verificador')).rejects.toMatchObject({ motivo: 'acesso', razao: 'SEM_A_PERMISSAO' });
  });
  it('a autorização tirada pela loja é "acesso"; o Google fora do ar, não', async () => {
    g.aceita = false;
    expect(await recusa(p.renovar('renovacao-de-mentira'))).toBe('acesso');
    for (const com of [RECUSA.fora, 'cai'] as const) {
      g.recusar = { parte: '/token', com };
      expect(await recusa(p.renovar('renovacao-de-mentira'))).toBe('fora');
    }
    g.recusar = { parte: '/token', com: { status: 401, corpo: { error: 'invalid_client' } } };
    expect(await recusa(p.renovar('renovacao-de-mentira'))).toBe('fora');
  });
});

describe('os perfis', () => {
  it('junta os de todas as contas, com o endereço, e pula o que não tem a forma do Google', async () => {
    g.contas = [{ name: 'accounts/11' }, { name: 'accounts/12' }, { name: '../outra' }];
    g.locais['accounts/12'] = [{ name: 'locations/22', title: 'Bar do Teste, Norte' }, { name: 'locations/../9', title: 'Torto' }];
    expect(await p.perfis('acesso-de-uma-hora')).toEqual([
      { perfil: PERFIL, nome: 'Bar do Teste, Centro', endereco: 'Rua do Teste, 10, Rio de Janeiro' }, { perfil: 'accounts/12/locations/22', nome: 'Bar do Teste, Norte', endereco: '' },
    ]);
  });
});

describe('as avaliações', () => {
  const nota = (reviewId: string, dia: string, o: object = {}) => ({ reviewId, starRating: 'TWO', comment: 'Veio frio.', createTime: `${dia}T20:00:00Z`, updateTime: `${dia}T20:00:00Z`, reviewer: { displayName: 'Nome de Quem Avaliou' }, ...o });
  const desde = Date.parse('2026-12-15T00:00:00Z');

  it('lê página por página até o começo do período, e o nome de quem avaliou não passa daqui', async () => {
    g.porPagina = 2;
    g.avaliacoes[PERFIL] = [nota('a', '2027-01-13'), nota('b', '2027-01-10'), nota('c', '2027-01-02'), nota('d', '2026-11-01'), nota('e', '2026-10-01')];
    const r = await p.avaliacoes('acesso-de-uma-hora', PERFIL, desde);
    expect([r.itens.map((x) => x.externoId), r.completa, g.pedidosA('/reviews').length]).toEqual([['a', 'b', 'c'], true, 2]);
    expect(JSON.stringify(r)).not.toContain('Nome de Quem');
    expect(g.pedidos[0].url.searchParams.get('orderBy')).toBe('updateTime desc');
  });
  it('a resposta em análise e a recusada ainda não valem como respondida', () => {
    const com = (reviewReplyState?: string) => doGoogle(nota('a', '2027-01-13', { reviewReply: { comment: 'Desculpe.', updateTime: '2027-01-14T10:00:00Z', reviewReplyState } }))!;
    expect([com('PENDING'), com('REJECTED'), com('APPROVED'), com()].map((x) => [x.noLugar, x.daResposta, x.resposta])).toEqual([
      ['aberta', 'conferindo', null], ['aberta', 'recusada', null], ['respondida', null, 'Desculpe.'], ['respondida', null, 'Desculpe.'],
    ]);
    expect(doGoogle(nota('a', '2027-01-13', { starRating: 'STAR_RATING_UNSPECIFIED', comment: undefined }))).toMatchObject({ nota: null, texto: null, noLugar: 'aberta' });
    expect([doGoogle({ starRating: 'ONE' }), doGoogle({ reviewId: 'x' })]).toEqual([null, null]);
  });
  it('cada recusa vira um motivo: o Google que ainda não liberou, a loja que tirou a autorização e o que está fora do ar', async () => {
    const com = async (r: any) => {
      g.recusar = { parte: '/reviews', com: r };
      return recusa(p.avaliacoes('acesso-de-uma-hora', PERFIL, desde));
    };
    expect([await com(RECUSA.cotaZero), await com(RECUSA.desligada), await com(RECUSA.semPermissao), await com(RECUSA.cotaCheia), await com(RECUSA.fora), await com('cai'), await com(RECUSA.sumiu)]).toEqual([
      'esperando', 'esperando', 'acesso', 'fora', 'fora', 'fora', 'sumiu',
    ]);
    expect(await com({ status: 302 })).toBe('fora');
    expect(await com({ status: 200 })).toBe('fora');
  });
  it('um perfil com a forma errada nem vai ao Google', async () => {
    expect(await recusa(p.avaliacoes('acesso-de-uma-hora', 'accounts/1/locations/2/../../outro', desde))).toBe('sumiu');
    expect(await recusa(p.responder('acesso-de-uma-hora', 'accounts/1?x=/locations/2', 'a', 'Desculpe pelo frio.'))).toBe('acesso');
    expect(g.pedidos).toHaveLength(0);
  });
});

describe('o que o público vê do perfil, e a mudança', () => {
  const ONDE = '/v1/locations/21';
  const mudar = (soConferir: boolean) => p.mudar('acesso-de-uma-hora', PERFIL, 'phoneNumbers', { phoneNumbers: { primaryPhone: '+5521955550140', additionalPhones: [] } }, soConferir);
  beforeEach(() => {
    g.mostrados['locations/21'] = { location: { phoneNumbers: { primaryPhone: '(21) 95555-0188' } }, diffMask: 'phoneNumbers.primaryPhone' };
  });

  it('pede só o horário, os feriados e o telefone, sem a conta na frente', async () => {
    expect(await p.mostrado('acesso-de-uma-hora', PERFIL)).toEqual(g.mostrados['locations/21']);
    const [feito] = g.pedidos;
    expect([feito.metodo, feito.url.origin, feito.url.pathname, feito.url.searchParams.get('readMask')]).toEqual([
      'GET', 'https://mybusinessbusinessinformation.googleapis.com', `${ONDE}:getGoogleUpdated`, 'regularHours,specialHours,phoneNumbers',
    ]);
  });
  it('a prévia vai com "só conferir", e a mudança leva um campo só', async () => {
    await mudar(true);
    await mudar(false);
    expect(g.pedidos.map((x) => [x.metodo, x.url.pathname, x.url.search])).toEqual([
      ['PATCH', ONDE, '?updateMask=phoneNumbers&validateOnly=true'], ['PATCH', ONDE, '?updateMask=phoneNumbers'],
    ]);
    expect(JSON.parse(g.pedidos[1].corpo)).toEqual({ phoneNumbers: { primaryPhone: '+5521955550140', additionalPhones: [] } });
  });
  it('a recusa tem motivo; a resposta que se perdeu só é "incerta" quando a mudança era para valer', async () => {
    for (const [com, soConferir, motivo] of [
      [RECUSA.texto, true, 'texto'], [RECUSA.semPermissao, false, 'acesso'], [RECUSA.desligada, false, 'esperando'], [RECUSA.cotaZero, true, 'esperando'], [RECUSA.cotaCheia, false, 'fora'],
      [RECUSA.sumiu, false, 'sumiu'], [RECUSA.fora, true, 'fora'], ['cai', true, 'fora'], ['cai', false, 'incerta'],
    ] as const) {
      g.recusar = { parte: ONDE, com };
      expect([await recusa(mudar(soConferir)), soConferir]).toEqual([motivo, soConferir]);
    }
    g.recusar = { parte: ONDE, com: 'cai' };
    expect(await recusa(p.mostrado('acesso-de-uma-hora', PERFIL))).toBe('fora');
    g.recusar = null;
    expect(await recusa(p.mostrado('acesso-vencido', PERFIL))).toBe('acesso');
  });
  it('um perfil com a forma errada nem vai ao Google', async () => {
    for (const errado of ['locations/21', 'accounts/11/locations/21/../22', ''])
      for (const q of [() => p.mostrado('acesso-de-uma-hora', errado), () => p.mudar('acesso-de-uma-hora', errado, 'phoneNumbers', {}, true)]) expect(await recusa(q())).toBe('sumiu');
    expect(g.pedidos).toEqual([]);
  });
});

describe('a resposta', () => {
  beforeEach(() => {
    g.avaliacoes[PERFIL] = [{ reviewId: 'a/b=', starRating: 'ONE', updateTime: '2027-01-13T20:00:00Z' }];
  });
  const mandar = () => p.responder('acesso-de-uma-hora', PERFIL, 'a/b=', 'Desculpe pelo frio.');

  it('só o "aprovada" do Google confirma na hora', async () => {
    expect((await mandar()).situacao).toBe('confirmada');
    expect(g.pedidos[0]).toMatchObject({ metodo: 'PUT', corpo: '{"comment":"Desculpe pelo frio."}' });
    expect(g.pedidos[0].url.pathname).toBe('/v4/accounts/11/locations/21/reviews/a%2Fb%3D/reply');
    for (const [estado, situacao] of [['PENDING', 'conferindo'], [null, 'conferindo'], ['REJECTED', 'recusada']] as const) {
      g.estadoDaResposta = estado;
      expect((await mandar()).situacao).toBe(situacao);
    }
  });
  it('sem resposta do Google, não se sabe se entrou: é "incerta", e nunca "fora"', async () => {
    g.recusar = { parte: '/reply', com: 'cai' };
    expect(await recusa(mandar())).toBe('incerta');
    g.recusar = { parte: '/reply', com: RECUSA.texto };
    expect(await recusa(mandar())).toBe('texto');
    g.recusar = { parte: '/reply', com: RECUSA.fora };
    expect(await recusa(mandar())).toBe('fora');
  });
  it('nenhuma recusa leva o acesso, o segredo ou o endereço', async () => {
    g.recusar = { parte: '', com: 'cai' };
    for (const q of [mandar(), p.renovar('renovacao-de-mentira'), p.trocarCodigo('codigo-bom', 'verificador')]) {
      const e: any = await q.catch((x) => x);
      expect(`${e.message} ${e.stack} ${JSON.stringify(e)}`).not.toMatch(/acesso-de-uma-hora|renovacao-de-mentira|segredo-de-mentira|googleapis|codigo-bom/);
    }
  });
});
