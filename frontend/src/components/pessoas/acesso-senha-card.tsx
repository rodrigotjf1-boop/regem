'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const selectCls = 'flex h-11 w-full rounded-md border border-input bg-card px-3 text-sm';

type Pessoa = {
  id: string;
  nome: string;
  email?: string | null;
  usuario?: string | null;
  /** Só para presidente e gerente (o servidor não manda aos outros). */
  temSenha?: boolean;
  senhaProvisoria?: boolean;
};

function situacaoDaSenha(p: Pessoa): string {
  if (p.temSenha === undefined) return '';
  if (!p.temSenha) return 'Sem senha: ainda não entra no Regem por usuário e senha.';
  if (p.senhaProvisoria) return 'Com senha provisória: ainda não criou a própria senha.';
  return 'Já criou a própria senha.';
}

// A senha de acesso de um colaborador, definida pelo gestor: vale só para o primeiro acesso (mig 593). Ao entrar com ela, a
// pessoa cria a dela. Serve para quem está chegando e para quem esqueceu a senha. RBAC no servidor.
export function AcessoSenhaCard() {
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [naoLeu, setNaoLeu] = useState(false);
  const [id, setId] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [salvando, setSalvando] = useState<'senha' | 'codigo' | null>(null);
  // O código aparece uma vez: o banco guarda só o resumo dele.
  const [codigo, setCodigo] = useState<{ nome: string; login: string; valor: string } | null>(null);

  const ler = useCallback(async () => {
    try {
      setPessoas(((await api.colaboradores()) as Pessoa[]) ?? []);
      setNaoLeu(false);
    } catch {
      setNaoLeu(true);
    }
  }, []);
  useEffect(() => {
    void ler();
  }, [ler]);

  const alvo = pessoas.find((p) => p.id === id);

  function escolher(novo: string) {
    setId(novo);
    setEmail('');
    setSenha('');
    setCodigo(null);
  }

  async function definir(gerar: boolean) {
    if (!alvo) return toast.error('Escolha um colaborador.');
    if (!gerar && senha.trim().length < 6) return toast.error('A senha deve ter ao menos 6 caracteres.');
    setSalvando(gerar ? 'codigo' : 'senha');
    setCodigo(null);
    try {
      const r = (await api.definirSenhaColaborador(alvo.id, {
        email: email.trim() || undefined,
        ...(gerar ? { gerar: true } : { senha: senha.trim() }),
      })) as { codigo?: string; usuario?: string | null; email?: string | null };
      if (gerar && r?.codigo) setCodigo({ nome: alvo.nome, login: r.usuario || r.email || '', valor: r.codigo });
      else toast.success('Senha provisória definida. No primeiro acesso, o Regem pede a senha nova.');
      setSenha('');
      setEmail('');
      await ler();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao definir senha');
    } finally {
      setSalvando(null);
    }
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(codigo?.valor ?? '');
      toast.success('Código copiado.');
    } catch {
      toast.error('Não deu para copiar. Anote o código.');
    }
  }

  return (
    <Card className="p-4">
      <h2 className="font-display text-sm font-bold">Acesso &amp; senha</h2>
      <p className="mb-3 mt-0.5 text-xs text-muted-foreground">
        Para quem está chegando ou esqueceu a senha. O que você definir aqui é provisório: no primeiro acesso, o Regem pede que a
        pessoa crie a senha dela. Fica registrado na auditoria.
      </p>
      {naoLeu && (
        <p role="alert" className="mb-3 text-xs text-destructive">
          Não consegui ler a lista de colaboradores.{' '}
          <button type="button" className="font-semibold underline" onClick={() => void ler()}>
            Tentar de novo
          </button>
        </p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="acesso-senha-id" className="text-xs">Colaborador</Label>
          <select id="acesso-senha-id" className={selectCls} value={id} onChange={(e) => escolher(e.target.value)}>
            <option value="">— selecione —</option>
            {pessoas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}{p.usuario || p.email ? ` · ${p.usuario || p.email}` : ''}
              </option>
            ))}
          </select>
          {alvo && situacaoDaSenha(alvo) && <p className="text-xs text-muted-foreground">{situacaoDaSenha(alvo)}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="acesso-senha-email" className="text-xs">E-mail de login {alvo?.email ? '(atual)' : '(opcional)'}</Label>
          <Input id="acesso-senha-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={alvo?.email || 'voce@empresa.com'} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="acesso-senha-senha" className="text-xs">Senha provisória</Label>
          <Input id="acesso-senha-senha" type="text" autoComplete="off" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="mín. 6 caracteres" />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" onClick={() => void definir(false)} disabled={!!salvando}>
          {salvando === 'senha' ? 'Salvando…' : 'Definir senha'}
        </Button>
        <Button type="button" variant="outline" onClick={() => void definir(true)} disabled={!!salvando}>
          {salvando === 'codigo' ? 'Gerando…' : 'Gerar código'}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Uma senha simples, como 123456, só vale para quem trabalha na loja e não é da gestão. Para gerente, supervisão e quem entra
        pela internet, use “Gerar código”.
      </p>
      {codigo && (
        <div role="status" className="mt-3 rounded-lg border border-ok/40 bg-ok/10 p-3">
          <p className="text-xs">
            Código de acesso de <strong className="break-words">{codigo.nome}</strong>
            {codigo.login && <> (entra com <strong className="break-all">{codigo.login}</strong>)</>}. Ele aparece só agora: passe para a
            pessoa.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <code className="font-mono text-xl font-bold tracking-widest">{codigo.valor}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => void copiar()}>
              Copiar
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
