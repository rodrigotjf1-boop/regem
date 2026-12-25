'use client';

import Link from 'next/link';
import { Dado, Secao } from '@/components/convocacao/pecas';
import { buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { reais } from '@/lib/api-convocacao';
import type { EntregadorAberto } from '@/lib/api-entregadores';
import { PastaDoMotofrete } from './pasta-do-motofrete';
import { SaidasEKm } from './saidas-e-km';
import { NOME_DO_VINCULO, comASemana, nomeDoModelo, nomeDoVeiculo } from './textos';

// A GAVETA DE QUEM É EMPREGADO (protótipo, aba "Entregadores", o Diego): o vínculo, a pasta do motofrete, as saídas com o km e o
// caminho para a conta do dia, que se confere e se paga em Pessoas › Contratação › Contas do dia — aqui ela não se repete. Serve
// também aos outros vínculos (CLT, horista, diarista, prestador): as linhas que são só do intermitente não aparecem neles.

export function SecoesDoIntermitente({ e, desligado, aoMudar }: { e: EntregadorAberto; desligado: boolean; aoMudar: () => void }) {
  const intermitente = e.vinculo === 'intermitente';
  const moto = e.veiculo === 'moto';
  const comConta = e.dias.filter((d) => d.contaId);

  return (
    <>
      <dl className="m-0 space-y-1.5">
        <Dado rotulo="Vínculo">{intermitente ? 'Intermitente, com carteira assinada' : (NOME_DO_VINCULO[e.vinculo] ?? e.vinculo)}</Dado>
        {e.funcao && <Dado rotulo="Função">{e.funcao}</Dado>}
        <Dado rotulo="Entrega de">
          {nomeDoVeiculo(e.veiculo)}
          {!e.veiculoInformado && <span className={`block text-xs font-normal ${texto2}`}>Nada informado no cadastro: vale moto.</span>}
        </Dado>
        {e.horaDiaCentavos != null && <Dado rotulo="Valor da hora">{reais(e.horaDiaCentavos)}</Dado>}
        {e.periculosidadePct > 0 && <Dado rotulo="Periculosidade">{e.periculosidadePct}%, pelo trabalho em moto</Dado>}
        {moto && (
          <Dado rotulo="A moto">
            Ressarcimento por km, em contrato à parte
            {e.kmCentavos != null && <span className={`block text-xs font-normal ${texto2}`}>{reais(e.kmCentavos)} por km</span>}
          </Dado>
        )}
        {!intermitente && <Dado rotulo="Como é pago aqui">{nomeDoModelo(e.modeloDePagamento)}</Dado>}
        <Dado rotulo="Despacho">{intermitente ? 'A loja convoca e escolhe quem leva' : 'A loja escolhe quem leva'}</Dado>
      </dl>

      <Secao id="pasta-do-motofrete" titulo="Pasta do motofrete">
        <PastaDoMotofrete
          colaboradorId={e.colaboradorId}
          pasta={e.pasta}
          dono={{ nome: e.nome, sexo: e.sexo, vinculo: e.vinculo, ehSubstituto: false }}
          veiculo={e.veiculo}
          travam={e.documentosTravam}
          desligado={desligado}
          aoMudar={aoMudar}
        />
        {moto && (
          <p className={`m-0 break-words text-xs ${texto2}`}>
            Lei 12.009/2009, art. 2º, e CTB (o Código de Trânsito Brasileiro), art. 139-A. Quem emprega o motoboy responde junto pelos danos do descumprimento (art. 6º): a
            pasta prova o que a loja conferiu.
          </p>
        )}
      </Secao>

      {moto && <SaidasEKm dias={e.dias} medido={e.kmMedido !== false} />}

      {intermitente && (
        <Secao id="conta-do-entregador" titulo="A conta do dia">
          {comConta.length > 0 ? (
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {comConta.map((d) => (
                <li key={d.data}>
                  <Link href={`/contratacao?parte=contas&conta=${encodeURIComponent(d.contaId as string)}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                    A conta de {comASemana(d.data)}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 break-words">Nenhum dos últimos dias com saída tem conta ainda: ela nasce da convocação e do ponto.</p>
          )}
          <p className={`m-0 break-words text-xs ${texto2}`}>As horas{e.periculosidadePct > 0 ? ', a periculosidade' : ''}, o INSS e o recibo de cada dia ficam lá.</p>
        </Secao>
      )}
    </>
  );
}
