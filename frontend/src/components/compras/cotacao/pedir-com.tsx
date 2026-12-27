'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { reaisDe } from '@/lib/compras-prontas';
import { cotacaoDaRecusa, type CotacaoNaTela, type FornecedorNaCotacao, type PediuCom, type PrecoNaCotacao } from '@/lib/cotacoes';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';

/** "FAZER O PEDIDO COM…?": o preço escolhido vira um pedido pronto em Estoque › Pedidos. Nada sai daqui, e o fornecedor de sempre não muda. */
export function PedirCom({ c, f, preco, voltarPara, aoFechar, aoPedir, aoAnotar, aoRecusar }: {
  c: CotacaoNaTela;
  f: FornecedorNaCotacao;
  preco: PrecoNaCotacao;
  voltarPara: string;
  aoFechar: () => void;
  aoPedir: (r: PediuCom) => void;
  /** Falta o dia da entrega: a pessoa anota antes. */
  aoAnotar: () => void;
  /** A cotação mudou, ou fechou: ela aparece como está, com o motivo. */
  aoRecusar: (motivo: string, c: CotacaoNaTela) => void;
}) {
  const idDoErro = `${useId()}-erro`;
  const [pedindo, setPedindo] = useState(false);
  const [erro, setErro] = useState('');
  const irPara = useLevarOFoco();

  async function pedir() {
    if (pedindo) return;
    setPedindo(true);
    setErro('');
    try {
      aoPedir(await apiCompras.pedirCom(c.id, c.versao, f.rascunhoId));
    } catch (e) {
      const motivo = handleApiError(e, 'Não consegui deixar o pedido pronto agora.');
      const nova = e instanceof ApiError ? cotacaoDaRecusa(e.details) : null;
      if (nova) return aoRecusar(motivo, nova);
      setPedindo(false);
      setErro(motivo);
      irPara(idDoErro);
    }
  }

  return (
    <Dialogo titulo={`Fazer o pedido com ${f.fornecedor.nome}?`} aoFechar={aoFechar} fecharNoFundo={false} voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>Voltar</Button>
          {preco.chegaEm ? (
            <Button type="button" className={BOTAO_DO_PE} disabled={pedindo} onClick={() => void pedir()}>{pedindo ? 'Deixando pronto…' : 'Deixar pronto'}</Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} onClick={aoAnotar}>Anotar o dia</Button>
          )}
        </>
      }>
      <div className="space-y-4 text-sm" data-pedir-com={f.numero}>
        {erro && <Faixa id={idDoErro} tom="critico" alerta titulo={erro} texto="Nada foi pedido." />}
        <Pares>
          <Par rotulo="Produto">
            {c.titulo}
            {preco.vem && <span className={`block text-xs ${texto2}`}>Vêm {preco.vem}: a embalagem é inteira.</span>}
          </Par>
          <Par rotulo="Preço"><span className="whitespace-nowrap font-mono">{reaisDe(preco.precoCentavos)}</span> {preco.medida}</Par>
          <Par rotulo="Total com frete">
            <b className="whitespace-nowrap font-mono">{reaisDe(preco.totalCentavos)}</b>
            <span className={`block text-xs ${texto2}`}>{preco.frete}</span>
          </Par>
          {preco.chega && (
            <Par rotulo="Chega">
              {preco.chega}
              {preco.atraso && <span className={`block text-xs ${texto2}`}>{preco.atraso}</span>}
            </Par>
          )}
          <Par rotulo="Paga">{preco.paga}</Par>
        </Pares>
        {!preco.chegaEm && <Faixa tom="aviso" titulo="Falta o dia em que ele entrega." texto="O pedido é para um dia. Pergunte a ele e anote." />}
        {f.novo && <Faixa tom="marca" titulo="Fornecedor novo" texto="Ele ainda não entregou nada a você. Confira o contato antes de mandar." />}
        {preco.chegaEm && <p className="break-words">Fica pronto em Estoque › Pedidos. Nada sai agora.</p>}
      </div>
    </Dialogo>
  );
}
