'use client';

import { Dado, Secao } from '@/components/convocacao/pecas';
import { texto2 } from '@/components/ui/lista';
import type { EntregadorAberto } from '@/lib/api-entregadores';
import { PagamentoDoMei } from './pagamento-do-mei';
import { PastaDoMotofrete } from './pasta-do-motofrete';
import { SubstitutoDoMei } from './substituto-do-mei';
import { diasDoMes, nomeDoModelo } from './textos';

// A GAVETA DO MEI PRESTADOR (protótipo, aba "Entregadores", o Elias): o que o separa do empregado, os seis cuidados da
// contabilidade — o que o Regem garante e o que a loja confere fora dele —, a pasta, o substituto e o pagamento com a NFS-e.

const CUIDADOS: { titulo: string; texto: string; noRegem: boolean }[] = [
  {
    titulo: 'Autonomia',
    texto: 'Sem ordens diretas e sem punição por recusar corrida ou faltar. No Regem: o pedido é oferecido, e recusar não tem efeito.',
    noRegem: true,
  },
  {
    titulo: 'Substituição',
    texto: 'Ele pode mandar outro profissional habilitado. No Regem: o substituto indicado por ele, com os documentos.',
    noRegem: true,
  },
  { titulo: 'Sem exclusividade', texto: 'Pode atender outras lojas e aplicativos. Fora do Regem: a loja não pede exclusividade.', noRegem: false },
  { titulo: 'Horário flexível', texto: 'Sem ponto rígido nem escala fixa. No Regem: fora da Escala e do ponto.', noRegem: true },
  {
    titulo: 'Pagamento por entrega, com a NFS-e',
    texto: 'Sempre com a nota do CNPJ dele. No Regem: somente taxa por entrega, e o pagamento só sai com a NFS-e anexada.',
    noRegem: true,
  },
  {
    titulo: 'Equipamento dele',
    texto: 'Moto, bag e EPI (equipamento de proteção individual), sem uniforme com a marca da loja. Fora do Regem: a loja confere.',
    noRegem: false,
  },
];

function Cuidados() {
  return (
    <Secao id="cuidados-do-mei" titulo="Os 6 cuidados da contabilidade">
      <ul className="m-0 list-none space-y-2 p-0">
        {CUIDADOS.map((c) => (
          <li key={c.titulo} className="flex min-w-0 items-start gap-2">
            <span className={`mt-0.5 grid h-6 w-6 flex-none place-items-center rounded-full text-xs font-bold ${c.noRegem ? 'bg-ok/15' : 'bg-secondary'}`}>
              <span aria-hidden="true">{c.noRegem ? '✓' : '·'}</span>
              <span className="sr-only">{c.noRegem ? 'O Regem garante:' : 'A loja confere:'}</span>
            </span>
            <span className="min-w-0 flex-1 break-words">
              <b className="block">{c.titulo}</b>
              <span className={`block text-xs ${texto2}`}>{c.texto}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className={`m-0 break-words text-xs ${texto2}`}>
        A contabilidade avisa: o mesmo entregador todo fim de semana &quot;acende um alerta&quot;. Se a loja precisar exigir horário, exclusividade no turno ou punir falta, o
        MEI não serve: o caminho é o intermitente.
      </p>
    </Secao>
  );
}

export function SecoesDoMei({ e, desligado, aoMudar }: { e: EntregadorAberto; desligado: boolean; aoMudar: () => void }) {
  return (
    <>
      <div className="min-w-0 break-words rounded-md border-l-4 border-primary bg-primary/10 px-3 py-2" role="note">
        <b className="block">Prestador de serviço, não empregado</b>
        Reforço que escolhe as corridas: o pedido é oferecido e ele aceita ou recusa; recebe só por entrega, contra a NFS-e do CNPJ dele; fica fora da Escala e do ponto.
      </div>
      <dl className="m-0 space-y-1.5">
        <Dado rotulo="CNPJ (MEI)">{e.cnpjMascarado ?? 'falta no cadastro'}</Dado>
        <Dado rotulo="Atividade">Motoboy independente · CNAE (o código da atividade) 5320-2/02</Dado>
        <Dado rotulo="Como é pago">{nomeDoModelo(e.modeloDePagamento)}</Dado>
        <Dado rotulo="Escala e ponto">Fora dos dois</Dado>
        <Dado rotulo="Dias com entrega">{diasDoMes(e.diasComEntrega)}</Dado>
      </dl>

      <Cuidados />

      <Secao id="pasta-do-motofrete" titulo="Pasta do motofrete">
        <PastaDoMotofrete
          colaboradorId={e.colaboradorId}
          pasta={e.pasta}
          dono={{ nome: e.nome, sexo: e.sexo, vinculo: 'mei', ehSubstituto: false }}
          veiculo={e.veiculo}
          travam={e.documentosTravam}
          desligado={desligado}
          aoMudar={aoMudar}
        />
        {e.veiculo === 'moto' && (
          <p className={`m-0 break-words text-xs ${texto2}`}>
            Pela letra da Lei 12.009 (art. 6º), quem firma &quot;contrato de prestação continuada&quot; com o motoboy também responde junto pelos danos: isso pode alcançar o MEI
            chamado com frequência.
          </p>
        )}
      </Secao>

      <SubstitutoDoMei e={e} desligado={desligado} aoMudar={aoMudar} />
      {e.nfse && <PagamentoDoMei e={e} p={e.nfse} desligado={desligado} aoMudar={aoMudar} />}
    </>
  );
}
