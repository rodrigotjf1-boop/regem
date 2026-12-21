'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { toast } from '@/lib/toast';
import { apiVencimentos, type ItemQueAPrecisa, type OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { mensagemDoErro } from './partes';
import type { Preenchido } from './gaveta-guardar';

// VENCIMENTOS — "O que esta loja precisa ter" (protótipo `mockups/regem-vencimentos.html`). Na V1 a lista é a que a DMS sugere
// para uma loja de comida (sem a regra da cidade, que é a V3 — VD-6). "Preciso ter" põe o papel na lista como "Faltando";
// "Não se aplica" tira da conta; o que já foi guardado aparece como "Guardado". Cada marca vai ao servidor na hora, com a
// mesma trava do "Guardar um papel" (a marca e o papel guardado não se cruzam).

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; loja: { id: string; nome: string }; itens: ItemQueAPrecisa[] };

export function GavetaPrecisa({
  opcoes,
  lojaInicial,
  aoFechar,
  aoMudar,
  aoGuardar,
}: {
  opcoes: OpcoesDeVencimentos;
  lojaInicial?: string;
  aoFechar: () => void;
  aoMudar: () => void;
  aoGuardar: (p: Preenchido) => void;
}) {
  const variasLojas = opcoes.lojas.length > 1;
  const [loja, setLoja] = useState(lojaInicial ?? (variasLojas ? '' : (opcoes.lojas[0]?.id ?? '')));
  const [estado, setEstado] = useState<Estado | null>(null);
  const [marcando, setMarcando] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const idLoja = useId();

  const carregar = useCallback(() => {
    if (variasLojas && !loja) {
      ler.invalidar();
      setEstado(null);
      return;
    }
    setEstado({ tipo: 'carregando' });
    ler(
      () => apiVencimentos.precisa(loja || undefined),
      (r) => setEstado({ tipo: 'pronto', loja: r.loja, itens: r.itens }),
      (e) => setEstado({ tipo: 'erro', msg: mensagemDoErro(e, 'Não consegui abrir a lista agora.') }),
    );
  }, [ler, loja, variasLojas]);
  useEffect(() => carregar(), [carregar]);

  const marcar = async (lojaId: string, tipo: string, marca: 'faltando' | 'nao_se_aplica' | null) => {
    setMarcando(tipo);
    try {
      await apiVencimentos.marcarPrecisa({ unidadeId: lojaId, tipo, marca });
      toast.success(marca === 'faltando' ? 'Entrou na lista como "Faltando".' : marca === 'nao_se_aplica' ? 'Fora da conta.' : 'Marca tirada.');
      aoMudar();
      carregar();
    } catch (e) {
      toast.error(mensagemDoErro(e, 'Não deu para marcar agora. Tente de novo.'));
    } finally {
      setMarcando(null);
    }
  };

  let lista: React.ReactNode = null;
  if (estado?.tipo === 'carregando')
    lista = (
      <div aria-busy="true">
        <p className="sr-only" role="status">Abrindo a lista…</p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado?.tipo === 'erro')
    lista = (
      <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-56">{estado.msg}</span>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </div>
    );
  else if (estado?.tipo === 'pronto') {
    const lojaId = estado.loja.id;
    lista = (
      <ul className="divide-y divide-border rounded-md border border-border">
        {estado.itens.map((it) => (
          <li key={it.tipo} className="flex flex-wrap items-center gap-2 p-3">
            <span className="min-w-0 flex-1 basis-48 text-sm font-bold">{it.nome}</span>
            <span className="flex flex-wrap items-center gap-2">
              {it.estado === 'guardado' ? (
                <Selo tom="ok">Guardado</Selo>
              ) : it.estado === 'faltando' ? (
                <>
                  <Selo>Faltando</Selo>
                  <Button type="button" size="sm" onClick={() => aoGuardar({ unidadeId: lojaId, tipo: it.tipo })}>
                    Guardar o papel
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={marcando !== null} onClick={() => marcar(lojaId, it.tipo, 'nao_se_aplica')}>
                    Não se aplica
                  </Button>
                </>
              ) : it.estado === 'nao_se_aplica' ? (
                <>
                  <Selo>Não se aplica</Selo>
                  <Button type="button" variant="outline" size="sm" disabled={marcando !== null} onClick={() => marcar(lojaId, it.tipo, 'faltando')}>
                    Preciso ter
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="outline" size="sm" disabled={marcando !== null} onClick={() => marcar(lojaId, it.tipo, 'faltando')}>
                    Preciso ter
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={marcando !== null} onClick={() => marcar(lojaId, it.tipo, 'nao_se_aplica')}>
                    Não se aplica
                  </Button>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Gaveta
      titulo="O que esta loja precisa ter"
      aoFechar={aoFechar}
      media
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm">
          É a lista que a DMS sugere para uma loja de comida. Marque o que a loja precisa ter: entra na lista como "Faltando" até alguém guardar o papel. O que não se aplica sai da conta.
        </p>
        {variasLojas && (
          <div className="max-w-sm space-y-1">
            <Label htmlFor={idLoja}>Loja</Label>
            <Select id={idLoja} value={loja} onChange={(e) => setLoja(e.target.value)}>
              <option value="">Escolha a loja</option>
              {opcoes.lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
            </Select>
          </div>
        )}
        {variasLojas && !loja ? <p className={`text-sm ${texto2}`}>Escolha a loja para ver a lista dela.</p> : lista}
        <p className={`text-sm ${texto2}`}>Não é parecer jurídico. Quem diz quem é dispensado é a prefeitura ou o estado.</p>
      </div>
    </Gaveta>
  );
}
