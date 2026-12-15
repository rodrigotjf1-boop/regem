'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import {
  api,
  ApiError,
  getCategoria,
  type DadosPessoaisDoColaborador,
  type MudancaDosDadosPessoais,
} from '@/lib/api';
import { cpfValido, mascaraCpf } from '@/lib/br';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';

// OS DADOS PESSOAIS DO COLABORADOR (mig 576): CPF, sexo e nascimento, na edição de Cadastros › Colaboradores (e logo depois
// de cadastrar uma pessoa). Só o presidente e o gerente veem a parte — a tela esconde, o servidor recusa (403) e confere a
// hierarquia e a loja. Só na NUVEM: no servidor da loja a rota nem responde (o `CloudOnlyGuard` devolve 404) e a parte diz
// onde se informam. O sexo liga o aviso do domingo a cada 2 semanas das empregadas na escala (CLT, art. 386).

const NASCIMENTO_MINIMO = '1900-01-01';
const SO_PELA_NUVEM = 'Os dados pessoais se informam pelo Regem na internet.';
const PARA_QUE_SERVEM =
  'Só o presidente e o gerente veem. O CPF e o nascimento servem ao eSocial e ao ponto; o sexo, ao eSocial e à folga de domingo das empregadas, que a escala confere.';

type Estado =
  | { tipo: 'lendo' }
  | { tipo: 'pela-nuvem' }
  | { tipo: 'recusado'; msg: string }
  | { tipo: 'erro'; msg: string }
  | { tipo: 'pronto'; gravado: DadosPessoaisDoColaborador };

type Campos = { cpf: string; sexo: '' | 'M' | 'F'; nascimento: string };

const camposDe = (g: DadosPessoaisDoColaborador): Campos => ({
  cpf: g.cpf ? mascaraCpf(g.cpf) : '',
  sexo: g.sexo === 'M' || g.sexo === 'F' ? g.sexo : '',
  nascimento: g.dataNascimento ?? '',
});

/** A recusa do `CloudOnlyGuard` (a rota só da nuvem chamada no servidor da loja): 404 SEM a mensagem do serviço. */
const ehSoDaNuvem = (e: unknown) => e instanceof ApiError && e.status === 404 && e.message === 'Not Found';

/** A parte só aparece para o presidente e o gerente (a mesma régua do `@Roles` da rota; o servidor confere de novo). */
export function veDadosPessoais(): boolean {
  const categoria = getCategoria();
  return categoria === 'presidente' || categoria === 'gerente';
}

export function DadosPessoais({ colaboradorId, nome }: { colaboradorId: string; nome?: string }) {
  if (!veDadosPessoais()) return null;
  // A chave pela pessoa (com prefixo próprio, V102): trocar de pessoa recomeça a leitura e os campos.
  return <DadosPessoaisDaPessoa key={`dados-pessoais-${colaboradorId}`} colaboradorId={colaboradorId} nome={nome} />;
}

function DadosPessoaisDaPessoa({ colaboradorId, nome }: { colaboradorId: string; nome?: string }) {
  const id = useId();
  const [estado, setEstado] = useState<Estado>(NO_SERVIDOR_DA_LOJA ? { tipo: 'pela-nuvem' } : { tipo: 'lendo' });
  const [campos, setCampos] = useState<Campos>({ cpf: '', sexo: '', nascimento: '' });
  const [erroCpf, setErroCpf] = useState('');
  const [erroNascimento, setErroNascimento] = useState('');
  const [erroSalvar, setErroSalvar] = useState('');
  const [salvando, setSalvando] = useState(false);
  // O "hoje" da loja, lido depois de montar (V35, V46): o teto do seletor de data.
  const [hoje, setHoje] = useState('');
  useEffect(() => setHoje(hojeNaLoja()), []);

  // Só a leitura mais nova vale (V64): o "Tentar de novo" e a gravação passam por cima da que ainda estava no ar.
  const leitura = useRef(0);
  const ler = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    const n = ++leitura.current;
    setEstado({ tipo: 'lendo' });
    api
      .dadosPessoais(colaboradorId)
      .then((g) => {
        if (n !== leitura.current) return;
        setEstado({ tipo: 'pronto', gravado: g });
        setCampos(camposDe(g));
        setErroCpf('');
        setErroNascimento('');
        setErroSalvar('');
      })
      .catch((e: unknown) => {
        if (n !== leitura.current) return;
        if (ehSoDaNuvem(e)) return setEstado({ tipo: 'pela-nuvem' });
        // A recusa do servidor (a hierarquia, a pessoa de outra loja) não melhora tentando de novo: diz o motivo e para.
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return setEstado({ tipo: 'recusado', msg: e.message });
        setEstado({ tipo: 'erro', msg: e instanceof Error ? e.message : 'Não foi possível ler.' });
      });
  }, [colaboradorId]);
  useEffect(() => {
    ler();
  }, [ler]);

  const conferirCpf = (v: string): string => {
    const d = v.replace(/\D/g, '');
    if (!d) return '';
    if (d.length !== 11) return 'O CPF tem 11 números.';
    return cpfValido(d) ? '' : 'CPF inválido (confira os números).';
  };
  const conferirNascimento = (v: string): string => {
    if (!v) return '';
    if (v < NASCIMENTO_MINIMO) return 'A data de nascimento vai de 01/01/1900 até hoje.';
    if (hoje && v > hoje) return 'A data de nascimento não pode ser no futuro.';
    return '';
  };

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (estado.tipo !== 'pronto' || salvando) return;
    const g = estado.gravado;
    const mCpf = conferirCpf(campos.cpf);
    const mNasc = conferirNascimento(campos.nascimento);
    setErroCpf(mCpf);
    setErroNascimento(mNasc);
    if (mCpf || mNasc) {
      toast.error('Confira os campos destacados.');
      return;
    }
    // Só o que mudou desde a leitura: ausente mantém; o campo esvaziado vai como null e apaga (V16, V122).
    const cpf = campos.cpf.replace(/\D/g, '') || null;
    const sexo = campos.sexo || null;
    const dataNascimento = campos.nascimento || null;
    const mudanca: MudancaDosDadosPessoais = {};
    if (cpf !== (g.cpf ?? null)) mudanca.cpf = cpf;
    if (sexo !== (g.sexo ?? null)) mudanca.sexo = sexo;
    if (dataNascimento !== (g.dataNascimento ?? null)) mudanca.dataNascimento = dataNascimento;
    if (!Object.keys(mudanca).length) {
      toast.success('Os dados pessoais já estavam assim.');
      return;
    }
    setErroSalvar('');
    setSalvando(true);
    leitura.current++; // a leitura que ainda estivesse no ar não pinta por cima do que o servidor gravar
    try {
      const salvo = await api.salvarDadosPessoais(colaboradorId, mudanca);
      setEstado({ tipo: 'pronto', gravado: salvo });
      setCampos(camposDe(salvo));
      toast.success('Dados pessoais salvos.');
    } catch (err) {
      // 409 (o CPF de outra pessoa), 400 (o motivo) e 403: a mensagem do servidor, como veio.
      const msg = err instanceof Error ? err.message : 'Não foi possível salvar os dados pessoais.';
      setErroSalvar(msg);
      toast.error(msg);
    } finally {
      setSalvando(false);
    }
  }

  const titulo = `Dados pessoais${nome ? ` de ${nome}` : ''}`;
  const idTitulo = `${id}-titulo`;

  return (
    <section aria-labelledby={idTitulo} className="space-y-3 rounded-lg border border-border bg-secondary/20 p-3">
      <h3 id={idTitulo} className="break-words font-display text-sm font-semibold">
        {titulo}
      </h3>

      {estado.tipo === 'pela-nuvem' && <p className="text-sm text-muted-foreground">{SO_PELA_NUVEM}</p>}

      {estado.tipo === 'lendo' && (
        <p role="status" className="text-sm text-muted-foreground">
          Carregando os dados pessoais…
        </p>
      )}

      {estado.tipo === 'recusado' && <p className="break-words text-sm text-muted-foreground">{estado.msg}</p>}

      {estado.tipo === 'erro' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 break-words text-destructive">Não consegui ler os dados pessoais. {estado.msg}</span>
          <Button type="button" variant="outline" size="sm" onClick={ler}>
            Tentar de novo
          </Button>
        </div>
      )}

      {estado.tipo === 'pronto' && (
        <form onSubmit={salvar} className="space-y-3" noValidate>
          <p className="text-xs text-muted-foreground">{PARA_QUE_SERVEM}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-cpf`}>CPF</Label>
              <Input
                id={`${id}-cpf`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="000.000.000-00"
                value={campos.cpf}
                onChange={(e) => {
                  setCampos((c) => ({ ...c, cpf: mascaraCpf(e.target.value) }));
                  if (erroCpf) setErroCpf('');
                }}
                onBlur={(e) => setErroCpf(conferirCpf(e.target.value))}
                aria-invalid={erroCpf ? 'true' : undefined}
                aria-describedby={erroCpf ? `${id}-cpf-erro` : undefined}
                className={erroCpf ? 'border-destructive' : undefined}
              />
              {erroCpf && (
                <p id={`${id}-cpf-erro`} role="alert" className="text-xs text-destructive">
                  {erroCpf}
                </p>
              )}
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-sexo`}>Sexo</Label>
              <Select
                id={`${id}-sexo`}
                value={campos.sexo}
                onChange={(e) => {
                  const v = e.target.value;
                  setCampos((c) => ({ ...c, sexo: v === 'M' || v === 'F' ? v : '' }));
                }}
              >
                <option value="">Não informado</option>
                <option value="F">Feminino</option>
                <option value="M">Masculino</option>
              </Select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-nascimento`}>Data de nascimento</Label>
              <Input
                id={`${id}-nascimento`}
                type="date"
                min={NASCIMENTO_MINIMO}
                max={hoje || undefined}
                value={campos.nascimento}
                onChange={(e) => {
                  setCampos((c) => ({ ...c, nascimento: e.target.value }));
                  if (erroNascimento) setErroNascimento('');
                }}
                onBlur={(e) => setErroNascimento(conferirNascimento(e.target.value))}
                aria-invalid={erroNascimento ? 'true' : undefined}
                aria-describedby={erroNascimento ? `${id}-nascimento-erro` : undefined}
                className={erroNascimento ? 'border-destructive' : undefined}
              />
              {erroNascimento && (
                <p id={`${id}-nascimento-erro`} role="alert" className="text-xs text-destructive">
                  {erroNascimento}
                </p>
              )}
            </div>
          </div>
          {erroSalvar && (
            <p role="alert" className="break-words text-sm text-destructive">
              {erroSalvar}
            </p>
          )}
          <Button type="submit" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar dados pessoais'}
          </Button>
        </form>
      )}
    </section>
  );
}
