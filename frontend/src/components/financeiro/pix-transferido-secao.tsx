'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { acoesDoPix, comoFoiRecebido, seloDoPix, type ListaDoPix, type PixRecebido, type RespostaDoPix } from '@/lib/pix-transferido';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { brl, Selo, Situacoes, texto2, TituloLista, Vazio, type Situacao } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';

// O QUE O DONO CONFERE (protótipo `mockups/regem-caixa-que-bate.html`, aba "O dono confere"; PX-2, PX-4 e PX-7): cada Pix transferido que a
// loja recebeu, para bater com o extrato da conta dele. Só o presidente, só na nuvem. "Não caiu" não cancela a venda.

const SITUACOES: Situacao<PixRecebido>[] = [
  { rotulo: 'Esperando você', filtro: (l) => l.grupo === 'esperando', tom: 'aviso' },
  { rotulo: 'Confirmado', filtro: (l) => l.grupo === 'confirmado' },
  { rotulo: 'Não caiu', filtro: (l) => l.grupo === 'nao_caiu', tom: 'critico' },
];

export function PixTransferidoSecao() {
  const [lista, setLista] = useState<ListaDoPix | null>(null);
  const [erro, setErro] = useState(false);
  const [situacao, setSituacao] = useState(-1);
  /** O pagamento já respondido que a pessoa abriu para mudar. */
  const [mudando, setMudando] = useState<string | null>(null);
  const [gravando, setGravando] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const abriu = useRef(false);

  const carregar = useCallback(
    () =>
      ler(
        () => api.pixTransferido(),
        (r) => {
          setLista(r);
          setErro(false);
          // Abre no que espera o dono, quando há.
          if (!abriu.current && r.linhas.some(SITUACOES[0].filtro)) setSituacao(0);
          abriu.current = true;
        },
        () => setErro(true),
      ),
    [ler],
  );
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const trocar = (nova: PixRecebido) => setLista((l) => l && { ...l, linhas: l.linhas.map((x) => (x.id === nova.id ? nova : x)) });

  async function responder(linha: PixRecebido, resposta: RespostaDoPix) {
    if (gravando) return;
    setGravando(linha.id);
    ler.invalidar();
    try {
      trocar(await api.responderPixTransferido(linha.id, { resposta, versao: linha.versao }));
      setMudando(null);
      toast.success('Resposta guardada.');
    } catch (e) {
      const agora = (e as { details?: { linha?: PixRecebido } })?.details?.linha;
      if (agora) trocar(agora);
      toast.error(e instanceof Error ? e.message : 'Não deu para guardar agora. Tente de novo.');
    } finally {
      setGravando(null);
      void carregar(); // o total do período é do servidor
    }
  }

  const linhas = lista?.linhas ?? [];
  const visiveis = situacao < 0 ? linhas : linhas.filter(SITUACOES[situacao].filtro);
  const variasLojas = new Set(linhas.map((l) => l.loja)).size > 1;

  return (
    <section aria-labelledby="pix-transferido-titulo" className="space-y-4">
      <TituloLista
        id="pix-transferido-titulo"
        titulo="Pix transferido"
        total={linhas.length}
        mostrando={visiveis.length}
        um="pagamento"
        varios="pagamentos"
        extra={lista ? `últimos ${lista.dias} dias · ${brl(lista.totalCentavos / 100)}` : undefined}
        semLeitura={!lista}
      />
      <p className={`text-sm ${texto2}`}>Foi direto para a sua conta e não entra no caixa. Confira com o extrato e responda cada um.</p>
      {erro && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-destructive p-4 text-sm">
          <p role="alert" className="min-w-0 flex-1 basis-60">
            <b>Não deu para ler os pagamentos agora.</b>
            {lista && ' Aparecem os da última leitura.'}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void carregar()}>Tentar de novo</Button>
        </Card>
      )}
      {!lista ? (
        !erro && <SkeletonList rows={4} />
      ) : linhas.length === 0 ? (
        <Vazio>
          <div>
            <p className="font-semibold text-foreground">Nenhum Pix transferido nos últimos {lista.dias} dias</p>
            <p className="mt-1">Quando alguém pagar direto na sua conta, aparece aqui para você conferir.</p>
          </div>
        </Vazio>
      ) : (
        <>
          <Situacoes base={linhas} opcoes={SITUACOES} valor={situacao} aoMudar={setSituacao} todas={{ rotulo: 'Todos', filtro: () => true }} />
          {visiveis.length === 0 ? (
            <Vazio aoLimpar={() => setSituacao(-1)} />
          ) : (
            <Card className="p-0">
              <ul className="divide-y divide-border" aria-label="Pagamentos em Pix transferido">
                {visiveis.map((l) => {
                  const selo = seloDoPix(l);
                  const acoes = acoesDoPix(l, mudando === l.id);
                  return (
                    <li key={l.id} data-pix={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
                      <div className="min-w-0 flex-1 basis-44">
                        <p className="whitespace-nowrap font-mono text-base font-bold">{brl(l.valorCentavos / 100)}</p>
                        <p className={`text-xs ${texto2}`}>
                          {dataHoraNaLoja(l.em)} · {l.onde}
                          {variasLojas && l.loja ? ` · ${l.loja}` : ''}
                        </p>
                      </div>
                      <div className="min-w-0 flex-1 basis-52">
                        <p className="break-words">{l.cliente ?? 'Sem nome'}</p>
                        <p className={`break-words text-xs ${texto2}`}>{comoFoiRecebido(l)}</p>
                      </div>
                      <div className="basis-40">
                        <Selo tom={selo.tom}>{selo.texto}</Selo>
                      </div>
                      <div className="flex basis-56 flex-wrap gap-2">
                        {acoes.map((a) => (
                          <Button
                            key={a.resposta}
                            type="button"
                            size="sm"
                            variant={a.principal ? 'default' : 'outline'}
                            className="min-h-11"
                            disabled={gravando !== null}
                            onClick={() => void responder(l, a.resposta)}
                          >
                            {a.texto}
                          </Button>
                        ))}
                        {acoes.length === 0 && (
                          <Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={() => setMudando(l.id)} aria-label={`Mudar a resposta de ${brl(l.valorCentavos / 100)}, ${l.onde}`}>
                            Mudar
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
          <p className={`text-xs ${texto2}`}>&quot;Não caiu&quot; não cancela a venda: marca o pagamento, para você decidir com a equipe.</p>
        </>
      )}
    </section>
  );
}
