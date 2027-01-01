'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Carregando } from '@/components/manutencao/pecas';
import { doErro } from '@/components/prazos-pessoas/use-envio';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { ApiError, handleApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// OS AJUSTES DE UMA PARTE, NUMA GAVETA: os das Fotos e os de Caixa e câmera são da empresa inteira, e só o presidente muda. A porta recebe só o que
// mudou (V16), com a versão que a tela mostrou; fechar com algo por salvar pergunta antes.

type DaPorta = { versao: number; podeMudar: boolean };
interface DosAjustes<A extends DaPorta> {
  /** Prefixo dos ids. */
  id: string;
  titulo: string;
  ler: () => Promise<A>;
  mudar: (corpo: { versao: number } & Record<string, unknown>) => Promise<A>;
  naTela: (a: A) => Valores;
  corpo: (valores: Valores, mudaram: readonly string[]) => Record<string, unknown>;
  grupos: GrupoDeAjustes[];
  /** O que o gerente faz aqui, já que não muda. */
  paraQuemSoVe: string;
}

export const nuncaMuda = (texto: string) => () => <span className="block break-words text-sm font-semibold">🔒 {texto}</span>;

export function AjustesEmGaveta<A extends DaPorta>({ aoFechar, aoSalvo, voltarPara, ...p }: DosAjustes<A> & { aoFechar: () => void; aoSalvo: () => void; voltarPara: string }) {
  const [pendentes, setPendentes] = useState(0);
  const [saindo, setSaindo] = useState(false);
  return (
    <>
      <Gaveta titulo="Ajustes" aoFechar={() => (pendentes ? setSaindo(true) : aoFechar())} voltarPara={voltarPara} media>
        <OsAjustes {...p} aoSalvo={aoSalvo} aoPender={setPendentes} />
      </Gaveta>
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={aoFechar}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.</p>
        </Dialogo>
      )}
    </>
  );
}

type DaTela = { aoSalvo: () => void; aoPender: (quantos: number) => void };

function OsAjustes<A extends DaPorta>(p: DosAjustes<A> & DaTela) {
  const { l, carregar, trocar } = useLeitura(p.ler, 0, 'Não consegui ler os ajustes agora.');
  if (l.tipo === 'lendo') return <Carregando texto="Lendo os ajustes" />;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return <Formulario {...p} dados={l.v} aoTrocar={trocar} />;
}

function Formulario<A extends DaPorta>({ id, titulo, mudar, naTela, corpo, grupos, paraQuemSoVe, dados, aoTrocar, aoSalvo, aoPender }: DosAjustes<A> & DaTela & { dados: A; aoTrocar: (a: A) => void }) {
  const salvos = naTela(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = dados.podeMudar ? alterados(grupos, valores, salvos) : [];
  const pender = useRef(aoPender);
  pender.current = aoPender;
  // Antes de a tela ser pintada: quem fecha logo depois de mudar também é perguntado.
  useLayoutEffect(() => pender.current(mudaram.length), [mudaram.length]);
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${id}-titulo`, true);

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    setSalvando(true);
    const enviados = valores;
    try {
      const novos = await mudar({ versao: dados.versao, ...corpo(valores, mudaram) });
      // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, naTela(novos)));
      aoTrocar(novos);
      aoSalvo();
      toast.success('Ajustes salvos.');
      irParaOTitulo();
    } catch (e) {
      // Outra pessoa salvou antes: a tela passa a comparar com o que está gravado agora, e o que foi mudado aqui continua por salvar.
      const deAgora = e instanceof ApiError && e.code === 'MUDOU' ? doErro<{ ajustes: A }>(e).ajustes : undefined;
      if (deAgora) {
        const gravados = naTela(deAgora);
        setValores((agora) => ({ ...valoresDepoisDeSalvar(enviados, agora, gravados), ...Object.fromEntries(mudaram.map((k) => [k, agora[k]])) }));
        // A recusa traz só o que mudou de valor: o que ela não diz (quem muda, os documentos) continua o da leitura.
        aoTrocar({ ...dados, ...deAgora });
      }
      setErro(handleApiError(e, 'Não consegui salvar agora. Tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-4">
      {!dados.podeMudar && <p className={`break-words text-sm ${texto2}`}>{paraQuemSoVe}</p>}
      <Ajustes
        id={id}
        titulo={titulo}
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setValores(salvos);
          setErro('');
          irParaOTitulo();
        }}
        salvando={salvando}
        erro={erro}
        somenteLer={!dados.podeMudar}
      />
    </div>
  );
}
