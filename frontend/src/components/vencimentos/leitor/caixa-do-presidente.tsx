'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiLeitor, type PapelMandado } from '@/lib/api-leitor';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { mensagemDoErro, tamanhoDoArquivo } from '../partes';
import { abrirEmOutraAba } from '../pecas';

// LEITOR DE DOCUMENTOS — a caixa do presidente (LD-5): o auto, o contrato, o seguro e a convenção que a gerência recebeu e mandou, pela
// tela ou pelo WhatsApp. Aqui o papel só espera: o prazo começa a contar quando ele é conferido e guardado.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; itens: PapelMandado[] };

export function CaixaDoPresidente({
  variasLojas,
  aoFechar,
  aoMudar,
  aoLer,
}: {
  variasLojas: boolean;
  aoFechar: () => void;
  /** Um papel saiu da caixa: a contagem da tela por baixo lê de novo. */
  aoMudar: () => void;
  aoLer: (m: PapelMandado) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [descartar, setDescartar] = useState<PapelMandado | null>(null);
  const [saindo, setSaindo] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    ler(
      () => apiLeitor.mandados(),
      (r) => setEstado({ tipo: 'pronto', itens: r.itens }),
      (e) => setEstado({ tipo: 'erro', msg: mensagemDoErro(e, 'Não consegui abrir a caixa agora.') }),
    );
  }, [ler]);
  useEffect(() => carregar(), [carregar]);

  const tirar = async (m: PapelMandado) => {
    if (saindo) return;
    setSaindo(true);
    try {
      await apiLeitor.descartarMandado(m.id);
      toast.success('Descartado. O arquivo não ficou guardado.');
    } catch (e) {
      toast.error(mensagemDoErro(e, 'Não deu para descartar agora. Tente de novo.'));
      // Só o que outra pessoa já resolveu sai da lista; na falha, o papel continua aqui.
      if (!(e instanceof ApiError) || (e.code !== 'LEITOR_MANDADO_RESOLVIDO' && e.code !== 'LEITOR_MANDADO_NAO_ENCONTRADO')) return setSaindo(false);
    }
    setSaindo(false);
    setDescartar(null);
    aoMudar();
    carregar();
  };

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Abrindo a caixa…
        </p>
        <SkeletonList rows={3} />
      </div>
    );
  else if (estado.tipo === 'erro')
    corpo = (
      <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-56">{estado.msg}</span>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </div>
    );
  else if (!estado.itens.length)
    corpo = (
      <p className="py-6 text-center text-sm" role="status">
        <b className="block font-display text-base">Nada esperando você</b>
        O papel que a gerência mandar aparece aqui.
      </p>
    );
  else
    corpo = (
      <ul className="space-y-3">
        {estado.itens.map((m) => (
          <li key={m.id} className="space-y-3 rounded-md border border-border p-3">
            <div className="text-sm">
              <b className="block break-words font-display text-base">
                {m.tipoNome}
                {variasLojas ? ` · ${m.loja}` : ''}
              </b>
              <span className="block break-words">
                {m.mandadoPor ? `Mandado por ${m.mandadoPor}` : 'Mandado pela gerência'}, {dataHoraNaLoja(m.mandadoEm)}, {m.porOnde === 'whatsapp' ? 'pelo WhatsApp' : 'pela tela'}
              </span>
              <span className={`block break-words ${texto2}`}>
                {m.arquivo.nome} · {tamanhoDoArquivo(m.arquivo.bytes)}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" aria-label={`Conferir e guardar: ${m.tipoNome}`} onClick={() => aoLer(m)}>
                Conferir e guardar
              </Button>
              <Button type="button" variant="outline" aria-label={`Abrir o arquivo: ${m.tipoNome}`} onClick={() => void abrirEmOutraAba(() => apiLeitor.arquivoDoMandado(m.id), m.arquivo.nome)}>
                Abrir o arquivo
              </Button>
              <Button type="button" variant="ghost" aria-label={`Descartar: ${m.tipoNome}`} onClick={() => setDescartar(m)}>
                Descartar
              </Button>
            </div>
          </li>
        ))}
      </ul>
    );

  return (
    <Gaveta
      titulo="Papéis que a gerência mandou"
      aoFechar={aoFechar}
      media
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-4">
        {estado.tipo === 'pronto' && estado.itens.length > 0 && <p className="text-sm">O Regem só conta o prazo depois que você conferir e guardar.</p>}
        {corpo}
      </div>
      {descartar && (
        <Dialogo
          alerta
          titulo="Descartar este papel?"
          aoFechar={() => setDescartar(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setDescartar(null)}>
                Voltar
              </Button>
              <Button type="button" variant="destructive" disabled={saindo} onClick={() => void tirar(descartar)}>
                {saindo ? 'Descartando…' : 'Descartar'}
              </Button>
            </>
          }
        >
          <p className="break-words text-sm">
            {descartar.tipoNome}, {descartar.loja}. O arquivo sai da caixa e não fica no Regem, e nenhum prazo dele é avisado.
          </p>
        </Dialogo>
      )}
    </Gaveta>
  );
}
