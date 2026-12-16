'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { distApi, getDistToken, setDistToken } from '@/lib/api';

// O passo da entrada: a senha; o código do app autenticador (quem já o cadastrou); ou o CADASTRO do app, obrigatório no
// primeiro acesso (AG0, A22) — a senha certa sem o segundo fator só abre o cadastro, e o código confirmado abre o console.
type Passo = 'senha' | 'codigo' | 'cadastro';
type Cadastro = { token: string; chave: string; uri: string; qr: string };

/** A chave em grupos de 4 letras, para digitar no app sem se perder. */
const emGrupos = (chave: string) => chave.replace(/(.{4})/g, '$1 ').trim();

// Login do CONSOLE DA DISTRIBUIÇÃO (Regem) — realm separado das lojas.
export default function DistLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [passo, setPasso] = useState<Passo>('senha');
  const [cadastro, setCadastro] = useState<Cadastro | null>(null);
  const [erro, setErro] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (getDistToken()) router.replace('/distribuicao');
  }, [router]);

  function entrouNoConsole(accessToken: string) {
    setDistToken(accessToken);
    router.replace('/distribuicao');
  }

  /** Volta ao começo (o token do cadastro venceu ou a chave mudou): a senha de novo devolve uma chave nova. */
  function recomecar(motivo: string) {
    setPasso('senha');
    setCadastro(null);
    setCodigo('');
    setErro(motivo);
  }

  async function abrirCadastro(token: string) {
    const r: any = await distApi.mfaIniciarNoCadastro(token);
    if (!r?.secret || !r?.uri) {
      recomecar('O app autenticador já foi cadastrado nesta conta. Entre de novo com a senha e o código do app.');
      return;
    }
    const qr = await QRCode.toDataURL(r.uri, { width: 200, margin: 1 }).catch(() => '');
    setCadastro({ token, chave: r.secret, uri: r.uri, qr });
    setCodigo('');
    setPasso('cadastro');
  }

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setErro('');
    setLoading(true);
    try {
      if (passo === 'cadastro' && cadastro) {
        try {
          const r: any = await distApi.mfaConfirmarNoCadastro(cadastro.token, codigo.trim());
          if (r?.access_token) entrouNoConsole(r.access_token);
          else recomecar('O app autenticador ficou cadastrado. Entre de novo com a senha e o código do app.');
        } catch (err: any) {
          if (err?.status === 401) recomecar('O tempo para cadastrar acabou (5 minutos). Entre de novo com a senha: o app vai precisar da chave nova.');
          else if (err?.status === 409) recomecar(err.message);
          else setErro(err instanceof Error ? err.message : 'Não foi possível confirmar o código.');
        }
        return;
      }
      const r: any = await distApi.login(email.trim(), senha, passo === 'codigo' ? codigo.trim() : undefined);
      if (r?.cadastrarSegundoFator && r?.tokenDoCadastro) {
        await abrirCadastro(r.tokenDoCadastro);
        return;
      }
      if (r?.mfaRequerido) {
        setPasso('codigo');
        return; // pede o código do app autenticador
      }
      entrouNoConsole(r.access_token);
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível entrar.');
    } finally {
      setLoading(false);
    }
  }

  const campoDoCodigo = (rotulo: string) => (
    <div className="space-y-1.5">
      <label htmlFor="codigo" className="text-sm text-slate-300">{rotulo}</label>
      <input
        id="codigo" inputMode="numeric" autoFocus required value={codigo}
        onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
        className="h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-center text-lg tracking-[0.4em] outline-none focus:border-amber-500"
        placeholder="000000" autoComplete="one-time-code"
      />
    </div>
  );

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-8 text-slate-100">
      <form onSubmit={entrar} className="w-full max-w-sm space-y-5 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl sm:p-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">Regem · Distribuição</p>
          <h1 className="mt-1 text-2xl font-bold">Console de controle</h1>
          <p className="mt-1 text-sm text-slate-400">Acesso restrito à equipe da distribuição.</p>
        </div>
        {passo !== 'cadastro' && (
          <>
            <div className="space-y-1.5">
              <label htmlFor="email" className="text-sm text-slate-300">E-mail</label>
              <input
                id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                className="h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm outline-none focus:border-amber-500"
                autoComplete="username" placeholder="voce@regem"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="senha" className="text-sm text-slate-300">Senha</label>
              <input
                id="senha" type="password" required value={senha} onChange={(e) => setSenha(e.target.value)}
                className="h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm outline-none focus:border-amber-500"
                autoComplete="current-password"
              />
            </div>
          </>
        )}
        {passo === 'codigo' && campoDoCodigo('Código de verificação (app autenticador)')}
        {passo === 'cadastro' && cadastro && (
          <section aria-labelledby="cadastro-titulo" className="space-y-4">
            <div>
              <h2 id="cadastro-titulo" className="text-base font-semibold">Cadastre o app autenticador</h2>
              <p className="mt-1 text-sm text-slate-400">
                O console pede o código de um app autenticador (Google Authenticator, Microsoft Authenticator, Authy…) em toda
                entrada. Leia o QR Code com o app — ou digite a chave — e confirme com o código de 6 números que ele mostra.
              </p>
            </div>
            {cadastro.qr && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cadastro.qr} alt="QR Code da chave do app autenticador" width={200} height={200} className="mx-auto rounded-lg bg-white p-2" />
            )}
            <div className="space-y-1">
              <p id="chave-rotulo" className="text-xs text-slate-400">Chave para digitar no app</p>
              <p aria-labelledby="chave-rotulo" className="break-all rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm tracking-wider text-amber-200">
                {emGrupos(cadastro.chave)}
              </p>
              <a href={cadastro.uri} className="inline-block text-xs text-amber-400 underline underline-offset-2 hover:text-amber-300">
                Abrir no app autenticador (neste aparelho)
              </a>
            </div>
            {campoDoCodigo('Código que o app mostra')}
            <p className="text-xs text-slate-500">Você tem 5 minutos para confirmar. Depois disso, entre de novo com a senha.</p>
          </section>
        )}
        <p role="alert" aria-live="polite" className={erro ? 'text-sm text-red-400' : 'sr-only'}>{erro}</p>
        <button
          type="submit" disabled={loading}
          className="h-11 w-full rounded-lg bg-amber-500 font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
        >
          {loading ? 'Entrando…' : passo === 'cadastro' ? 'Confirmar e entrar' : passo === 'codigo' ? 'Verificar' : 'Entrar'}
        </button>
        {passo !== 'senha' && (
          <button
            type="button" onClick={() => recomecar('')}
            className="w-full text-center text-xs text-slate-400 underline underline-offset-2 hover:text-slate-200"
          >
            Voltar e entrar com outra conta
          </button>
        )}
      </form>
    </div>
  );
}
