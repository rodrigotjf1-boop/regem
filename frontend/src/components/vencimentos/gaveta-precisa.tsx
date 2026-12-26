'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { toast } from '@/lib/toast';
import { apiVencimentos, type OQueALojaPrecisa, type OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { mensagemDoErro } from './partes';
import { RegraEmDuasLinhas } from './regra-da-cidade';
import type { Preenchido } from './gaveta-guardar';

// VENCIMENTOS — "O que esta loja precisa ter" (protótipo `mockups/regem-vencimentos.html`). A lista é a que a DMS sugere para
// uma loja de comida; o prazo, a norma e a conferência de cada papel vêm da regra da cidade (fase V3). Sem a cidade ou sem a
// regra, a tela diz por quê. "Preciso ter" põe o papel na lista como "Faltando"; "Não se aplica" tira da conta; o que já foi
// guardado aparece como "Guardado". Cada marca vai ao servidor na hora, com a
// mesma trava do "Guardar um papel" (a marca e o papel guardado não se cruzam). Com as certidões ligadas, elas vêm primeiro: são da
// empresa, e não de uma loja.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; r: OQueALojaPrecisa };

export function GavetaPrecisa({
  opcoes,
  lojaInicial,
  certidoes,
  aoFechar,
  aoMudar,
  aoGuardar,
}: {
  opcoes: OpcoesDeVencimentos;
  lojaInicial?: string;
  /** O bloco das certidões, só para o presidente e só com elas ligadas. */
  certidoes?: React.ReactNode;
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
      (r) => setEstado({ tipo: 'pronto', r }),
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

  /** A loja e a cidade (e o aviso de que a cidade não se sabe), em cima da lista. */
  let cabeca: React.ReactNode = null;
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
    const { loja: aLoja, semCidade, itens } = estado.r;
    const lojaId = aLoja.id;
    cabeca = (
      <>
        <p className="text-sm font-bold">
          {aLoja.nome}
          {aLoja.cidade ? ` · ${aLoja.cidade}` : ''}
        </p>
        {semCidade && (
          <p className="rounded-md border-l-4 border-warn bg-warn/10 p-3 text-sm" role="status">
            {semCidade}
          </p>
        )}
      </>
    );
    lista = (
      <ul className="divide-y divide-border rounded-md border border-border">
        {itens.map((it) => (
          <li key={it.tipo} className="flex flex-wrap items-center gap-2 p-3">
            <span className="min-w-0 flex-1 basis-56 space-y-1">
              <span className="block text-sm font-bold">{it.nome}</span>
              {it.regra ? <RegraEmDuasLinhas regra={it.regra} /> : it.semRegra && !semCidade ? <span className={`block text-sm ${texto2}`}>{it.semRegra}</span> : null}
            </span>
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
      titulo={certidoes ? 'O que a empresa precisa ter' : 'O que esta loja precisa ter'}
      aoFechar={aoFechar}
      media
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-4">
        {certidoes}
        {certidoes && <h3 className="border-t border-border pt-4 font-display text-base font-bold">Os papéis de cada loja</h3>}
        <p className="text-sm">
          O prazo e a norma de cada papel vêm das regras conferidas para a cidade. Marque o que a loja precisa ter: entra na lista como "Faltando" até alguém guardar o papel. O que não se aplica sai da conta.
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
        {variasLojas && !loja ? <p className={`text-sm ${texto2}`}>Escolha a loja para ver a lista dela.</p> : cabeca}
        {!(variasLojas && !loja) && lista}
        <p className={`text-sm ${texto2}`}>Não é parecer jurídico. Quem diz quem é dispensado é a prefeitura ou o estado.</p>
      </div>
    </Gaveta>
  );
}
