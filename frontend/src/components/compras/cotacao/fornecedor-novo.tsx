'use client';

import { useId, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { emailValido, mascaraTelefone, telefoneValido } from '@/lib/br';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';

/** "＋ cadastrar novo" de dentro da cotação: o mínimo para a mensagem chegar. O resto fica em Cadastros › Fornecedores. */
export function FornecedorNovo({ aoCadastrar, aoCancelar }: { aoCadastrar: (f: { id: string; nome: string }) => void; aoCancelar: () => void }) {
  const base = useId();
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [telefone, setTelefone] = useState('');
  const [erro, setErro] = useState('');
  const [guardando, setGuardando] = useState(false);
  // O segundo toque chega antes de a tela redesenhar, e a resposta pode se perder: a mesma ficha leva a mesma chave, e não nasce duas vezes.
  const emCurso = useRef(false);
  const intencao = useRef({ ficha: '', chave: '' });

  /** Mexeu na ficha: o aviso, que era do que estava escrito, sai. */
  const mudar = (guardar: (valor: string) => void, valor: string) => {
    guardar(valor);
    setErro('');
  };

  async function cadastrar() {
    if (emCurso.current) return;
    const ficha = { nome: nome.trim(), email: email.trim(), telefone: telefone.trim() };
    const falta =
      ficha.nome.length < 2 ? 'Escreva o nome do fornecedor.'
      : ficha.email && !emailValido(ficha.email) ? 'Confira o e-mail.'
      : ficha.telefone && !telefoneValido(ficha.telefone) ? 'Confira o telefone: o DDD e o número.'
      : '';
    setErro(falta);
    if (falta) return;
    emCurso.current = true;
    setGuardando(true);
    const assinatura = JSON.stringify(ficha);
    if (intencao.current.ficha !== assinatura) intencao.current = { ficha: assinatura, chave: uuid() };
    try {
      const f = await apiCompras.cadastrarFornecedor({ ...ficha, chave: intencao.current.chave });
      toast.success(`${f.nome} entrou em Cadastros › Fornecedores.`);
      aoCadastrar({ id: f.id, nome: f.nome });
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui cadastrar o fornecedor agora.'));
      setGuardando(false);
    } finally {
      emCurso.current = false;
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-border bg-secondary p-3" role="group" aria-labelledby={`${base}-titulo`}>
      <b id={`${base}-titulo`} className="block text-sm">Fornecedor novo</b>
      <div className="space-y-1.5">
        <Label htmlFor={`${base}-nome`}>Nome</Label>
        <Input id={`${base}-nome`} value={nome} maxLength={120} autoFocus autoComplete="off" aria-describedby={erro ? `${base}-erro` : undefined} onChange={(e) => mudar(setNome, e.target.value)} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${base}-email`}>E-mail</Label>
          <Input id={`${base}-email`} type="email" inputMode="email" value={email} maxLength={160} autoComplete="off" onChange={(e) => mudar(setEmail, e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${base}-telefone`}>WhatsApp</Label>
          <Input id={`${base}-telefone`} inputMode="tel" value={telefone} placeholder="(00) 00000-0000" autoComplete="off" onChange={(e) => mudar(setTelefone, mascaraTelefone(e.target.value))} />
        </div>
      </div>
      <p className={`break-words text-xs ${texto2}`}>Sem o e-mail nem o WhatsApp, a mensagem não tem para onde ir.</p>
      {erro && <p id={`${base}-erro`} role="alert" className="break-words text-sm font-semibold text-destructive">{erro}</p>}
      <span className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" className={`bg-card ${BOTAO_DO_PE}`} disabled={guardando} onClick={aoCancelar}>Cancelar</Button>
        <Button type="button" className={BOTAO_DO_PE} disabled={guardando} onClick={() => void cadastrar()}>{guardando ? 'Cadastrando…' : 'Cadastrar'}</Button>
      </span>
    </div>
  );
}
