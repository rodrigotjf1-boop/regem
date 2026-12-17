import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { DistribuicaoService } from './distribuicao.service';
import { DistribuicaoCadastroGuard, DistribuicaoGuard } from './distribuicao.guard';
import { apagarEsquemaDeTeste, comTravaDaEmpresa } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTRADA NO CONSOLE DA DISTRIBUIÇÃO (AG0, A22; mig 578) contra o Postgres de verdade: o segundo fator OBRIGATÓRIO — a senha
// certa sem ele só abre o cadastro (senha → cadastrar → código → entrou), nenhuma outra rota responde antes —, a trava por conta
// (5 erradas, a senha ou o código, travam 15 minutos) e a senha errada na auditoria da distribuição. As tabelas do console são
// só da nuvem (migs 123 e 171): num schema próprio, como as specs do vigia e da licença — o banco do CI é de loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('distribuicao-entrada-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');

// O código do app autenticador calculado AQUI, pela RFC 6238 (HMAC-SHA1, 30 s, 6 dígitos) — independente do `totp.ts`.
function codigoDoApp(segredoBase32: string, agora = Date.now()): string {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of segredoBase32.toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const passo = Math.floor(agora / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(passo / 2 ** 32), 0);
  msg.writeUInt32BE(passo >>> 0, 4);
  const h = createHmac('sha1', Buffer.from(bytes)).update(msg).digest();
  const o = h[h.length - 1] & 0x0f;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return (n % 1_000_000).toString().padStart(6, '0');
}
/** Um código que NÃO é o de agora nem o dos passos vizinhos (a janela ±1). */
function codigoErrado(segredo: string): string {
  const validos = [-30_000, 0, 30_000].map((d) => codigoDoApp(segredo, Date.now() + d));
  for (let i = 0; ; i++) {
    const c = String(100000 + i);
    if (!validos.includes(c)) return c;
  }
}

descrever('a entrada no console da distribuição (Postgres)', () => {
  const SCHEMA = `teste_console_entrada_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const db = drizzle(pool) as any;
  const jwt = new JwtService({});
  const svc = new DistribuicaoService(db, jwt, {} as any);
  const guarda = new DistribuicaoGuard(jwt, svc);
  const guardaDoCadastro = new DistribuicaoCadastroGuard(jwt, svc);
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;
  const ids: string[] = [];
  const antes = { lojas: process.env.JWT_SECRET, propria: process.env.DIST_JWT_SECRET };

  const pedido = (token: string) => {
    const req: any = { headers: { authorization: `Bearer ${token}` } };
    return { req, ctx: { switchToHttp: () => ({ getRequest: () => req }) } as any };
  };
  const passa = async (g: { canActivate: (c: any) => Promise<boolean> }, token: string) => {
    const { req, ctx } = pedido(token);
    try {
      return (await g.canActivate(ctx)) ? req : null;
    } catch (e) {
      if (e instanceof UnauthorizedException) return null;
      throw e;
    }
  };
  async function usuario(o: { senha: string; totp?: string | null; ativo?: boolean }) {
    const id = randomUUID();
    ids.push(id);
    const email = `console-${id.slice(0, 8)}@exemplo.test`;
    await q(
      `insert into usuario_distribuicao (id, nome, email, senha_hash, perfil, ativo, totp_secret, totp_ativo)
       values ($1, 'Pessoa do console', $2, $3, 'diretoria', $4, $5, $6)`,
      [id, email, await bcrypt.hash(o.senha, 4), o.ativo ?? true, o.totp ?? null, !!o.totp],
    );
    return { id, email };
  }
  const auditoria = async (id: string) =>
    (await q(`select acao, detalhe from distribuicao_auditoria where alvo = $1 or usuario_id = $1::uuid order by criado_em, id`, [id])) as any[];
  const erros = async (id: string) =>
    (await q(`select erros, travada_ate from senha_tentativa where porta = 'console' and chave = $1`, [id]))[0];

  beforeAll(async () => {
    process.env.JWT_SECRET = 'segredo-das-lojas-do-teste-com-mais-de-16';
    process.env.DIST_JWT_SECRET = 'segredo-proprio-do-console-do-teste-com-32-letras';
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '123_distribuicao_auth.sql'), 'utf8')));
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '171_distribuicao_mfa.sql'), 'utf8')));
  });
  afterAll(async () => {
    await pool.query(`delete from public.senha_tentativa where porta = 'console' and chave = any($1)`, [ids]).catch(() => {});
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
    if (antes.lojas === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = antes.lojas;
    if (antes.propria === undefined) delete process.env.DIST_JWT_SECRET;
    else process.env.DIST_JWT_SECRET = antes.propria;
  });

  it('o primeiro acesso: senha → cadastrar o app → código → entrou (e nenhuma rota do console responde antes)', async () => {
    const u = await usuario({ senha: 'senha-do-console-1' });
    const r: any = await svc.login(u.email, 'senha-do-console-1', undefined, '10.0.0.1');
    // A senha certa sem o segundo fator NÃO abre o console: só a vez de cadastrá-lo.
    expect(r).toEqual({ cadastrarSegundoFator: true, tokenDoCadastro: expect.any(String) });
    expect(r.access_token).toBeUndefined();
    // O token do cadastro não passa na guarda das rotas do console (só nas duas do cadastro).
    expect(await passa(guarda, r.tokenDoCadastro)).toBeNull();
    const noCadastro = await passa(guardaDoCadastro, r.tokenDoCadastro);
    expect(noCadastro).toMatchObject({ distUser: { sub: u.id, perfil: 'diretoria' }, distCadastro: true });
    // A senha certa não contou como errada.
    expect(await erros(u.id)).toEqual({ erros: 0, travada_ate: null });
    // Cadastrar: a chave, o QR (o otpauth://) e o código.
    const ini: any = await svc.mfaIniciar(noCadastro.distUser);
    expect(ini).toMatchObject({ ja: false, secret: expect.stringMatching(/^[A-Z2-7]{32}$/), uri: expect.stringMatching(/^otpauth:\/\/totp\//) });
    await expect(svc.mfaConfirmar(noCadastro.distUser, codigoErrado(ini.secret), '10.0.0.1', true)).rejects.toMatchObject({ status: 400 });
    const entrou: any = await svc.mfaConfirmar(noCadastro.distUser, codigoDoApp(ini.secret), '10.0.0.1', true);
    expect(entrou).toMatchObject({ ok: true, access_token: expect.any(String), usuario: { id: u.id, email: u.email } });
    // A sessão abre o console; o token do cadastro não vale mais (o segundo fator está ativo).
    expect(await passa(guarda, entrou.access_token)).toMatchObject({ distUser: { sub: u.id } });
    expect(await passa(guardaDoCadastro, r.tokenDoCadastro)).toBeNull();
    expect((await q(`select totp_ativo from usuario_distribuicao where id = $1`, [u.id]))[0].totp_ativo).toBe(true);
    expect(await erros(u.id)).toBeUndefined();
    // A ativação e a entrada vão na MESMA transação (o mesmo `criado_em`): comparadas sem a ordem entre elas.
    const trilha = await auditoria(u.id);
    expect(trilha[0]).toEqual({ acao: 'mfa_codigo_errado', detalhe: { erradas: 1, travou: false, peloCadastro: true } });
    expect(trilha.map((a) => a.acao).sort()).toEqual(['login', 'mfa_ativado', 'mfa_codigo_errado']);
    expect(trilha.find((a) => a.acao === 'login')?.detalhe).toEqual({ segundoFatorCadastrado: true });
    // A próxima entrada pede o código, sempre.
    expect(await svc.login(u.email, 'senha-do-console-1')).toEqual({ mfaRequerido: true });
    const denovo: any = await svc.login(u.email, 'senha-do-console-1', codigoDoApp(ini.secret));
    expect(await passa(guarda, denovo.access_token)).toMatchObject({ distUser: { sub: u.id } });
  });

  it('quem já tem o segundo fator: a senha pede o código; o errado é recusado e auditado; o certo entra — o cadastro não troca a chave', async () => {
    const segredo = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    const u = await usuario({ senha: 'senha-do-console-2', totp: segredo });
    expect(await svc.login(u.email, 'senha-do-console-2')).toEqual({ mfaRequerido: true });
    await expect(svc.login(u.email, 'senha-do-console-2', codigoErrado(segredo), '10.0.0.2')).rejects.toThrow('Código de verificação inválido.');
    const r: any = await svc.login(u.email, 'senha-do-console-2', codigoDoApp(segredo), '10.0.0.2');
    expect(await passa(guarda, r.access_token)).toMatchObject({ distUser: { sub: u.id } });
    expect((await auditoria(u.id)).map((a) => [a.acao, a.detalhe?.motivo ?? null])).toEqual([
      ['login_falhou', 'codigo'],
      ['login', null],
    ]);
    // Quem já tem o app não ganha chave nova pelo cadastro (a chave do app dele continua valendo).
    expect(await svc.mfaIniciar({ sub: u.id })).toEqual({ ja: true });
    expect((await q(`select totp_secret from usuario_distribuicao where id = $1`, [u.id]))[0].totp_secret).toBe(segredo);
  });

  it('a sessão antiga de quem NÃO cadastrou o segundo fator deixa de abrir o console', async () => {
    const u = await usuario({ senha: 'senha-do-console-3' });
    const antiga = jwt.sign({ sub: u.id, escopo: 'distribuicao', perfil: 'diretoria', nome: 'Pessoa do console' }, { secret: process.env.DIST_JWT_SECRET!, expiresIn: '12h' });
    expect(await passa(guarda, antiga)).toBeNull();
  });

  it('5 senhas erradas travam 15 minutos: a certa, na trava, ouve "Credenciais inválidas." sem ser conferida; a errada vai à auditoria; e-mail inventado não deixa rastro', async () => {
    const u = await usuario({ senha: 'senha-do-console-4' });
    for (let i = 0; i < 5; i++) await expect(svc.login(u.email, `errada-${i}`, undefined, '10.0.0.4')).rejects.toThrow('Credenciais inválidas.');
    const comparar = jest.spyOn(bcrypt, 'compare');
    try {
      await expect(svc.login(u.email, 'senha-do-console-4', undefined, '10.0.0.4')).rejects.toThrow('Credenciais inválidas.');
      expect(comparar).toHaveBeenCalledTimes(1); // a de mentira: o mesmo tempo da errada
    } finally {
      comparar.mockRestore();
    }
    const trilha = await auditoria(u.id);
    expect(trilha.map((a) => a.detalhe)).toEqual([
      ...[1, 2, 3, 4].map((n) => ({ motivo: 'senha', erradas: n, travou: false })),
      { motivo: 'senha', erradas: 5, travou: true },
      { motivo: 'travada', ate: expect.any(String) },
    ]);
    expect(JSON.stringify(trilha)).not.toContain('errada-');
    expect(trilha.every((a) => a.acao === 'login_falhou')).toBe(true);
    expect((await q(`select ip from distribuicao_auditoria where alvo = $1 limit 1`, [u.id]))[0].ip).toBe('10.0.0.4');
    // Passado o prazo, a certa segue (aqui, para o cadastro do segundo fator).
    await q(`update public.senha_tentativa set travada_ate = now() - interval '1 second' where porta = 'console' and chave = $1`, [u.id]);
    expect(await svc.login(u.email, 'senha-do-console-4')).toMatchObject({ cadastrarSegundoFator: true });
    // O e-mail que não existe: a mesma recusa, nada gravado.
    const antesDaTrilha = Number((await q(`select count(*)::int as n from distribuicao_auditoria`))[0].n);
    await expect(svc.login('ninguem@exemplo.test', 'qualquer')).rejects.toThrow('Credenciais inválidas.');
    expect(Number((await q(`select count(*)::int as n from distribuicao_auditoria`))[0].n)).toBe(antesDaTrilha);
  });

  it('o código do app conta no MESMO contador da senha: a senha certa no meio não zera; travado, o cadastro ouve 423', async () => {
    const segredo = 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU';
    const u = await usuario({ senha: 'senha-do-console-5', totp: segredo });
    // 4 senhas erradas, a certa sem o código (não conta nem zera), e o código errado: 5 → travado.
    for (let i = 0; i < 4; i++) await expect(svc.login(u.email, `errada-${i}`)).rejects.toThrow('Credenciais inválidas.');
    expect(await svc.login(u.email, 'senha-do-console-5')).toEqual({ mfaRequerido: true });
    expect(Number((await erros(u.id)).erros)).toBe(4);
    await expect(svc.login(u.email, 'senha-do-console-5', codigoErrado(segredo))).rejects.toThrow('Código de verificação inválido.');
    // Travado: nem a senha certa com o código certo entra.
    await expect(svc.login(u.email, 'senha-do-console-5', codigoDoApp(segredo))).rejects.toThrow('Credenciais inválidas.');
    // O cadastro (de quem ainda não tem o app) também respeita a trava: 423 com o prazo.
    const v = await usuario({ senha: 'senha-do-console-6' });
    const r: any = await svc.login(v.email, 'senha-do-console-6');
    const ini: any = await svc.mfaIniciar({ sub: v.id });
    await q(
      `insert into public.senha_tentativa (porta, chave, erros, ultimo_erro_em, travada_ate) values ('console', $1, 5, now(), now() + interval '15 minutes')
       on conflict (porta, chave) do update set erros = 5, ultimo_erro_em = now(), travada_ate = now() + interval '15 minutes'`,
      [v.id],
    );
    await expect(svc.mfaConfirmar({ sub: v.id }, codigoDoApp(ini.secret), undefined, true)).rejects.toMatchObject({ status: 423 });
    expect(r.tokenDoCadastro).toBeTruthy();
  });

  it('o cadastro de quem está no meio dele: uma chave nova troca a anterior; o código da anterior não ativa nada', async () => {
    const u = await usuario({ senha: 'senha-do-console-7' });
    const a: any = await svc.mfaIniciar({ sub: u.id });
    const b: any = await svc.mfaIniciar({ sub: u.id });
    expect(b.secret).not.toBe(a.secret);
    await expect(svc.mfaConfirmar({ sub: u.id }, codigoDoApp(a.secret), undefined, true)).rejects.toMatchObject({ status: 400 });
    expect((await q(`select totp_ativo from usuario_distribuicao where id = $1`, [u.id]))[0].totp_ativo).toBe(false);
    expect(await svc.mfaConfirmar({ sub: u.id }, codigoDoApp(b.secret), undefined, true)).toMatchObject({ ok: true, access_token: expect.any(String) });
  });
});
