'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { DIAS_DA_SEMANA, entregaDaRecusa, entregaPorExtenso, mesmaEntrega, type EntregaDoFornecedor } from '@/lib/compras-prontas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { dataCompleta, horaNaLoja } from '@/lib/notas-compra';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';
import { AceiteDoWhatsapp } from './aceite-do-whatsapp';

// "QUANDO ENTREGA", no cadastro do fornecedor (Cadastros › Fornecedores; mig 623): os dias em que ele entrega, a hora em que chega, até
// que hora da véspera ele aceita o pedido, e se aceita receber pelo WhatsApp da loja. É o que o pedido pronto precisa saber do
// fornecedor, e nada mais: o CNPJ, o contato e a conta continuam em "Como ele recebe".

type NaTela = Pick<EntregaDoFornecedor, 'dias' | 'entregaAs' | 'pedeAte'>;
type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; e: EntregaDoFornecedor };

export function QuandoEntrega({ id, nome, aoFechar, aoMudar }: {
  id: string;
  nome: string;
  aoFechar: () => void;
  /** Os dias, as horas ou o aceite foram guardados: quem abriu relê. */
  aoMudar?: () => void;
}) {
  const base = useId();
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [novo, setNovo] = useState<NaTela>({ dias: [], entregaAs: null, pedeAte: null });
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const [guardando, setGuardando] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const mostrar = (e: EntregaDoFornecedor) => {
    setEstado({ tipo: 'pronto', e });
    setNovo({ dias: e.dias, entregaAs: e.entregaAs, pedeAte: e.pedeAte });
  };
  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    void ler(
      () => apiCompras.entrega(id),
      mostrar,
      (x) => setEstado({ tipo: 'erro', msg: handleApiError(x, 'Não consegui abrir os dias de entrega agora.'), sumiu: x instanceof ApiError && x.status === 404 }),
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const gravada = estado.tipo === 'pronto' ? estado.e : null;
  const mudou = !!gravada && !mesmaEntrega(gravada, novo);
  const semDia = !novo.dias.length;

  async function guardar() {
    if (!gravada || guardando || !mudou) return;
    if (semDia && (novo.entregaAs || novo.pedeAte)) return setErro('Marque pelo menos um dia, ou apague as horas.');
    setGuardando(true);
    setErro('');
    setAviso('');
    try {
      mostrar(await apiCompras.salvarEntrega(id, { versao: gravada.versao, ...novo }));
      toast.success(semDia ? 'Dias de entrega apagados.' : 'Dias de entrega guardados. O próximo pedido pronto já usa.');
      aoMudar?.();
      aoFechar();
    } catch (x) {
      const agora = x instanceof ApiError ? entregaDaRecusa(x.details) : null;
      if (agora) {
        mostrar(agora);
        setAviso(handleApiError(x, 'Mudaram os dias de entrega enquanto você olhava.'));
      } else setErro(handleApiError(x, 'Não consegui guardar agora. Nada mudou.'));
    } finally {
      setGuardando(false);
    }
  }
  const mudar = (o: Partial<NaTela>) => {
    setErro('');
    setNovo((v) => ({ ...v, ...o }));
  };

  return (
    <Gaveta titulo={`Quando entrega: ${nome}`} aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>{mudou ? 'Cancelar' : 'Fechar'}</Button>
          {gravada && <Button type="button" className={BOTAO_DO_PE} disabled={!mudou || guardando} onClick={() => void guardar()}>{guardando ? 'Guardando…' : 'Guardar'}</Button>}
        </>
      }>
      {estado.tipo === 'carregando' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">Carregando os dias de entrega…</p>
          <SkeletonList rows={3} />
        </div>
      )}
      {estado.tipo === 'erro' && (
        <div role="alert" className="space-y-3 text-sm">
          <p className="break-words">{estado.msg}</p>
          {!estado.sumiu && <Button type="button" variant="outline" onClick={carregar}>Tentar de novo</Button>}
        </div>
      )}
      {gravada && (
        <div className="space-y-4">
          <p className={`break-words text-sm ${texto2}`}>É por aqui que o Regem sabe até quando mandar o pedido e até que dia o estoque precisa durar.</p>
          {aviso && <Faixa tom="aviso" alerta titulo={aviso} texto="Estes são os dias de agora." />}
          <fieldset className="space-y-2">
            <legend className="text-sm font-bold">Em que dias ele entrega</legend>
            <div className="flex flex-wrap gap-2">
              {DIAS_DA_SEMANA.map(({ dia, nome: doDia }) => {
                const ligado = novo.dias.includes(dia);
                return (
                  <button key={dia} type="button" aria-pressed={ligado} onClick={() => mudar({ dias: ligado ? novo.dias.filter((d) => d !== dia) : [...novo.dias, dia] })}
                    className={`min-h-11 rounded-md border px-3.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${ligado ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card'}`}>
                    {doDia}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`${base}-chega`}>Entrega às</Label>
              <Input id={`${base}-chega`} type="time" value={novo.entregaAs ?? ''} onChange={(e) => mudar({ entregaAs: e.target.value || null })} aria-describedby={`${base}-chega-dica`} />
              <p id={`${base}-chega-dica`} className={`text-xs ${texto2}`}>A hora em que costuma chegar.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${base}-ate`}>Pede até</Label>
              <Input id={`${base}-ate`} type="time" value={novo.pedeAte ?? ''} onChange={(e) => mudar({ pedeAte: e.target.value || null })} aria-describedby={`${base}-ate-dica`} />
              <p id={`${base}-ate-dica`} className={`text-xs ${texto2}`}>A última hora da véspera em que ele aceita o pedido.</p>
            </div>
          </div>
          {erro && <p role="alert" className="break-words text-sm font-semibold text-destructive">{erro}</p>}
          <Secao titulo="Como fica">
            <p className="break-words text-sm">{entregaPorExtenso(novo)}</p>
            {gravada.em && <p className={`break-words text-xs ${texto2}`}>Mudado {gravada.quem ? `por ${gravada.quem} ` : ''}em {dataCompleta(gravada.em)}, às {horaNaLoja(gravada.em)}.</p>}
          </Secao>
          {/* O aceite se guarda sozinho: os dias que a pessoa ainda não guardou, e a versão deles, ficam como estão. */}
          <AceiteDoWhatsapp fornecedorId={id} e={gravada}
            aoMudar={({ telefone, aceite }) => {
              setEstado({ tipo: 'pronto', e: { ...gravada, telefone, aceite } });
              aoMudar?.();
            }} />
        </div>
      )}
    </Gaveta>
  );
}
