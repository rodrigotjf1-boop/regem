'use client';

import { useEffect, useState } from 'react';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiForaDeVenda } from '@/lib/api-seguranca-alimentos';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { ONDE_VOLTA_A_VENDER } from '@/lib/fora-de-venda';
import { SITUACAO_DO_CANAL, type DeOnde, type RetratoDoPrato } from '@/lib/seguranca-alimentos';
import { CorpoDaGaveta, Dica, Linha, LINHAS, useGaveta } from './pecas';

// TIRAR UM PRATO DE VENDA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"; mig 637), do caso "passei mal" ou do
// aviso da Anvisa. Antes, de onde ele sai, que combos vão junto e que pedidos da cozinha já o levam; depois, canal por canal, o que saiu, o
// que ainda não respondeu e o que falta pausar no aplicativo. Nada diz "saiu" sem o servidor dizer. Voltar é noutra tela, com o PIN.

const DE_NOVO_MS = 10_000;

export function TirarDeVenda({
  produto,
  de,
  voltarPara,
  aoFechar,
  aoTirar,
}: {
  produto: { id: string; nome: string };
  de: DeOnde;
  voltarPara: string;
  aoFechar: () => void;
  /** Saiu de venda: quem abriu lê de novo o que mostra. */
  aoTirar: () => void;
}) {
  const envio = useEnvio();
  const { estado, g, carregar, trocar } = useGaveta<RetratoDoPrato>(() => apiForaDeVenda.retrato(produto.id, de), 'Não consegui ver onde este prato está à venda agora. Nada mudou.');
  const [feito, setFeito] = useState('');
  // Um aplicativo ainda não respondeu: a tela pergunta de novo até ele responder.
  const esperando = !!g?.fora && g.canais.some((c) => c.situacao === 'caminho');
  useEffect(() => (esperando ? lerComAbaVisivel(carregar, DE_NOVO_MS) : undefined), [esperando, carregar]);

  const tirar = () => {
    const oQue = { ...de, produtoId: produto.id };
    void envio.mandar(oQue, (pedido) => apiForaDeVenda.tirar({ ...oQue, pedido }), (r) => {
      trocar(r);
      setFeito(r.frase);
      aoTirar();
    });
  };
  const podeTirar = !!g?.podeTirar;
  return (
    <Dialogo
      titulo={g?.fora ? 'Fora de venda' : 'Tirar de venda?'}
      aoFechar={aoFechar}
      largura="lg"
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            {g?.fora ? 'Fechar' : 'Voltar'}
          </Button>
          {podeTirar && (
            <Button type="button" variant="destructive" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={tirar}>
              {envio.enviando ? 'Um instante…' : 'Tirar de venda'}
            </Button>
          )}
        </>
      }
    >
      <CorpoDaGaveta estado={estado} lendo="Vendo onde o prato está à venda" tentar={carregar}>
        {(r) => <Corpo r={r} nome={produto.nome} feito={feito} />}
      </CorpoDaGaveta>
      {envio.erro && (
        <p role="alert" className="mt-3 break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
          {envio.erro}
        </p>
      )}
    </Dialogo>
  );
}

function Corpo({ r, nome, feito }: { r: RetratoDoPrato; nome: string; feito: string }) {
  const desde = r.lojas.flatMap((l) => (l.fora ? [[l.nome, l.fora.quem && `tirado por ${l.fora.quem}`, l.fora.desde].filter(Boolean).join(', ')] : []));
  const falta = r.canais.some((c) => c.situacao === 'falta');
  return (
    <div className="space-y-4 text-sm" data-tirar-de-venda>
      {r.fora ? (
        <Faixa tom={falta ? 'aviso' : 'ok'} aoVivo titulo={feito || `${nome} está fora de venda`}>
          {`Para voltar a vender, ${ONDE_VOLTA_A_VENDER} pede o PIN.`}
        </Faixa>
      ) : (
        <p className="break-words focus:outline-none" tabIndex={-1} data-foco-inicial>
          <b>{nome}</b> sai agora de todos os canais que o Regem controla.
        </p>
      )}
      {r.aviso && <p className="break-words font-semibold">{r.aviso}</p>}
      {!r.fora && !r.podeTirar && <Dica>O seu perfil só vê. Quem tira de venda é o gerente da loja ou o presidente.</Dica>}
      {r.fora && !feito && desde.length > 0 && (
        <ul className="list-disc space-y-1 pl-5">
          {desde.map((d) => (
            <li key={d} className="break-words">
              {d}
            </li>
          ))}
        </ul>
      )}
      <Secao titulo={r.fora ? 'Canal por canal' : 'De onde sai'}>
        <ul className={LINHAS}>
          {r.canais.map((c) => (
            <Linha key={c.canal} titulo={c.nome} detalhe={c.frase}>
              {(r.fora || c.situacao === 'falta') && <Selo tom={SITUACAO_DO_CANAL[c.situacao].tom}>{SITUACAO_DO_CANAL[c.situacao].nome}</Selo>}
            </Linha>
          ))}
        </ul>
      </Secao>
      {r.combos.length > 0 && (
        <Secao titulo={r.fora ? 'Combos que saíram junto' : 'Combos que saem junto'}>
          <p className="break-words">{r.combos.join(', ')}.</p>
        </Secao>
      )}
      <Secao titulo="Pedidos que já estão na loja">
        {r.pedidos.length ? (
          <ul className={LINHAS}>
            {r.pedidos.map((p) => (
              <Linha key={`${p.numero}-${p.quando}-${p.loja ?? ''}`} titulo={p.numero} detalhe={[p.situacaoDita, p.quando, p.loja, p.leva.join(', ')].filter(Boolean).join(' · ')} />
            ))}
          </ul>
        ) : (
          <p className="break-words">Nenhum pedido aberto leva este prato.</p>
        )}
        <Dica>Os pedidos que já estão na cozinha não são cancelados. Quem decide sobre cada um é você.</Dica>
      </Secao>
      {!r.fora && <Dica>{`Para voltar a vender, peço o PIN, em ${ONDE_VOLTA_A_VENDER}.`}</Dica>}
    </div>
  );
}
