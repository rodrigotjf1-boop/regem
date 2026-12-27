'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiCozinha } from '@/lib/api-cozinha';
import type { Nomeado } from '@/lib/cozinha';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// ESCOLHER NO CADASTRO DA LOJA: os produtos do cardápio que vão na fritadeira (vários) ou o óleo do estoque (um). A busca é do servidor: o
// cardápio inteiro não cabe na tela, e quando há mais do que aparece a tela diz. `procurar` troca a fonte (as tarefas do dia, na Manutenção).

/** O óleo do estoque leva a unidade em que ele é contado. */
export type Escolhido = Nomeado & { unidade?: string };
type NaLista = Escolhido & { nota: string | null };
type Leitura = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; itens: NaLista[]; temMais: boolean };

export function EscolherDoCadastro({
  que = 'produto',
  procurar,
  vazio,
  maximo = Infinity,
  feminino = false,
  titulo,
  rotulo,
  lojaId,
  marcados,
  aoEscolher,
  aoFechar,
}: {
  que?: 'produto' | 'insumo';
  procurar?: (busca: string) => Promise<{ itens: NaLista[]; temMais: boolean }>;
  /** O que dizer quando a fonte não tem nada. */
  vazio?: string;
  /** Quantos cabem na escolha. */
  maximo?: number;
  /** "Nenhuma escolhida", "Usar estas". */
  feminino?: boolean;
  titulo: string;
  rotulo: string;
  lojaId: string;
  marcados: readonly Escolhido[];
  aoEscolher: (x: Escolhido[]) => void;
  aoFechar: () => void;
}) {
  const [campo, grupo] = [useId(), useId()];
  const [busca, setBusca] = useState('');
  const [pedida, setPedida] = useState('');
  const [tentativa, setTentativa] = useState(0);
  const [l, setL] = useState<Leitura>({ tipo: 'lendo' });
  const [escolhidos, setEscolhidos] = useState<Escolhido[]>([...marcados]);
  const ler = useRef(soAMaisNova()).current;
  const outraFonte = useRef(procurar);
  outraFonte.current = procurar;
  const varios = que === 'produto';
  const cheio = varios && escolhidos.length >= maximo;
  const o = feminino ? 'a' : 'o';

  // Uma leitura quando a pessoa para de escrever, e não uma por letra.
  useEffect(() => {
    const t = setTimeout(() => setPedida(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);
  useEffect(() => {
    setL({ tipo: 'lendo' });
    void ler(
      () => outraFonte.current?.(pedida) ?? apiCozinha.procurar({ que, busca: pedida, lojaId }),
      (r) => setL({ tipo: 'ok', ...r }),
      (e) => setL({ tipo: 'erro', msg: handleApiError(e, 'Não consegui procurar agora.') }),
    );
    return () => ler.invalidar();
  }, [ler, que, pedida, lojaId, tentativa]);

  const tem = (id: string) => escolhidos.some((x) => x.id === id);
  const marcar = ({ id, nome, unidade }: NaLista) => setEscolhidos((antes) => (varios ? (tem(id) ? antes.filter((x) => x.id !== id) : [...antes, { id, nome }]) : [{ id, nome, unidade }]));
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button
            type="button"
            className={BOTAO_DO_PE}
            disabled={!varios && !escolhidos.length}
            onClick={() => {
              aoEscolher(escolhidos);
              aoFechar();
            }}
          >
            {varios ? (feminino ? 'Usar estas' : 'Usar estes') : 'Usar este'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <div className="space-y-1.5">
          <Label htmlFor={campo}>{rotulo}</Label>
          <Input id={campo} type="search" data-foco-inicial autoComplete="off" maxLength={60} value={busca} placeholder="Digite parte do nome" onChange={(e) => setBusca(e.target.value)} />
        </div>
        {varios && (
          <p className={texto2} role="status">
            {escolhidos.length === 0 ? `Nenhum${feminino ? 'a' : ''} escolhid${o}.` : `${escolhidos.length} escolhid${o}${escolhidos.length === 1 ? '' : 's'}.`}
            {cheio && ' É o máximo.'}
          </p>
        )}
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <SkeletonList rows={4} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={() => setTentativa((n) => n + 1)} />}
        {l.tipo === 'ok' && !l.itens.length && <p>{pedida ? 'Nada com esse nome.' : (vazio ?? (varios ? 'Nenhum produto no cardápio desta loja.' : 'Nenhum insumo no estoque desta loja.'))}</p>}
        {l.tipo === 'ok' && l.itens.length > 0 && (
          <ul className="divide-y divide-border">
            {l.itens.map((x) => (
              <li key={x.id}>
                <label htmlFor={`${grupo}-${x.id}`} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                  <input
                    id={`${grupo}-${x.id}`}
                    type={varios ? 'checkbox' : 'radio'}
                    name={varios ? undefined : grupo}
                    checked={tem(x.id)}
                    disabled={cheio && !tem(x.id)}
                    onChange={() => marcar(x)}
                    className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
                  />
                  <span className="min-w-0 break-words">
                    <span className="block font-semibold">{x.nome}</span>
                    {x.nota && <span className={`block text-xs ${texto2}`}>{x.nota}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {l.tipo === 'ok' && l.temMais && <p className={texto2}>Há mais do que cabe aqui. Escreva parte do nome.</p>}
      </div>
    </Dialogo>
  );
}
