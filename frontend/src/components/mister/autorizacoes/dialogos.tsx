'use client';

import { useId, useState } from 'react';
import { apiAutorizacoes, type PorqueNaoEra } from '@/lib/api-autorizacoes';
import type { AutorizacaoAberta, OQueDaParaPedir, QuePede, TipoDeAutorizacao, UsoNaTela } from '@/lib/autorizacoes';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, Marca } from '@/components/financeiro/contas/pecas';
import { Label } from '@/components/ui/label';
import { SkeletonList } from '@/components/ui/skeleton';
import { Assinar, type OQueAssinar } from './assinar';
import { Dica, Escolher, Lista, Marcar, Quadro, useDecisao } from './pecas';

// AS DECISÕES das autorizações. Parar, dispensar a próxima vez e dizer "não era para fazer" valem na hora, sem o PIN. Só assinar pede o PIN.

const MOTIVO_MAXIMO = 300;

export type ParaParar = Pick<AutorizacaoAberta, 'id' | 'nome' | 'pode'>;
export type Decidir =
  | { o: 'assinar'; q: OQueAssinar }
  | { o: 'parar'; a: ParaParar }
  | { o: 'pararTodas'; botao: string; quais: string[] }
  | { o: 'desta'; id: string; texto: string }
  | { o: 'naoEra'; u: UsoNaTela }
  | { o: 'agoraNao'; item: QuePede }
  | { o: 'pedir'; opcoes: OQueDaParaPedir[]; tipo?: TipoDeAutorizacao };

type Fim = {
  /** `id`: a autorização que passou a valer. */
  aoFeito: (texto: string, id?: string) => void;
  aoReler: () => void;
  aoFechar: () => void;
  voltarPara: string;
};

export function Decisoes({ d, ...fim }: Fim & { d: Decidir }) {
  switch (d.o) {
    case 'assinar':
      return <Assinar q={d.q} {...fim} />;
    case 'parar':
      return <Parar a={d.a} {...fim} />;
    case 'pararTodas':
      return <PararTodas botao={d.botao} quais={d.quais} {...fim} />;
    case 'desta':
      return <NaoDestaVez id={d.id} texto={d.texto} {...fim} />;
    case 'naoEra':
      return <NaoEra u={d.u} {...fim} />;
    case 'agoraNao':
      return d.item.qual === 'pedido' ? <NegarOPedido item={d.item} {...fim} /> : <AgoraNao item={d.item} {...fim} />;
    default:
      return <Pedir opcoes={d.opcoes} tipo={d.tipo} {...fim} />;
  }
}

function Texto({ rotulo, valor, aoMudar }: { rotulo: string; valor: string; aoMudar: (v: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <textarea id={id} rows={2} maxLength={MOTIVO_MAXIMO} value={valor} onChange={(e) => aoMudar(e.target.value)} className={AREA_DE_TEXTO} />
    </div>
  );
}

function Parar({ a, aoFeito, aoReler, aoFechar, voltarPara }: Fim & { a: ParaParar }) {
  const [motivo, setMotivo] = useState('');
  const d = useDecisao({ aoReler });
  return (
    <Quadro titulo="Parar esta autorização?" botao="Parar" d={d} aoFechar={aoFechar} voltarPara={voltarPara} aoMandar={() => void d.mandar(() => apiAutorizacoes.parar(a.id, motivo), (r) => aoFeito(r.texto), 'Não consegui parar agora.')}>
      <p className="break-words">
        <b>{a.nome}</b>, {a.pode.naLoja}.
      </p>
      {a.pode.continuaEm && <p>{a.pode.continuaEm} ela continua valendo.</p>}
      <Texto rotulo="O motivo (opcional)" valor={motivo} aoMudar={setMotivo} />
      <Dica>Vale na hora. Daqui para a frente, ele pergunta.</Dica>
    </Quadro>
  );
}

function PararTodas({ botao, quais, aoFeito, aoReler, aoFechar, voltarPara }: Fim & { botao: string; quais: string[] }) {
  const [motivo, setMotivo] = useState('');
  const d = useDecisao({ aoReler });
  return (
    <Quadro titulo={`${botao}?`} botao={botao} d={d} aoFechar={aoFechar} voltarPara={voltarPara} aoMandar={() => void d.mandar(() => apiAutorizacoes.pararTodas(motivo), (r) => aoFeito(r.texto), 'Não consegui parar agora.')}>
      <Lista itens={quais} />
      <Texto rotulo="O motivo (opcional)" valor={motivo} aoMudar={setMotivo} />
      <Dica>O atendente e o andamento dos pedidos são ajustes da loja e continuam.</Dica>
      <Dica>{'No WhatsApp, é só escrever "para tudo".'}</Dica>
    </Quadro>
  );
}

function NaoDestaVez({ id, texto, aoFeito, aoReler, aoFechar, voltarPara }: Fim & { id: string; texto: string }) {
  const d = useDecisao({ aoReler });
  return (
    <Quadro titulo="Não desta vez?" botao="Não desta vez" d={d} aoFechar={aoFechar} voltarPara={voltarPara} aoMandar={() => void d.mandar(() => apiAutorizacoes.naoDestaVez(id), (r) => aoFeito(r.texto), 'Não consegui dispensar agora.')}>
      <p className="break-words">{texto}</p>
      <Dica>A autorização continua valendo para o mês que vem.</Dica>
    </Quadro>
  );
}

const PORQUES: readonly { v: PorqueNaoEra; rotulo: string; apoio?: string }[] = [
  { v: 'estoque_errado', rotulo: 'O estoque estava errado', apoio: 'Ele não tinha voltado de verdade.' },
  { v: 'nao_queria', rotulo: 'Eu não queria vender hoje', apoio: 'Marque como pausado de propósito, e ele não mexe mais.' },
  { v: 'outro', rotulo: 'Outro motivo' },
];
function NaoEra({ u, aoFeito, aoReler, aoFechar, voltarPara }: Fim & { u: UsoNaTela }) {
  const id = useId();
  // Os dois primeiros motivos são do produto que voltou. Nas outras, sobra dizer que não era para fazer.
  const doProduto = u.tipo === 'religar';
  const [porque, setPorque] = useState<PorqueNaoEra | null>(doProduto ? null : 'outro');
  const [pausar, setPausar] = useState(false);
  const d = useDecisao({ aoReler });
  return (
    <Quadro
      titulo="Não era para fazer" botao="Guardar" pronto={!!porque} d={d} aoFechar={aoFechar} voltarPara={voltarPara} focoNoCampo={doProduto}
      aoMandar={() => porque && void d.mandar(() => apiAutorizacoes.naoEra(u.usoId, porque, doProduto && pausar), (r) => aoFeito(r.texto), 'Não consegui guardar agora.')}
    >
      <p className="break-words">
        <b>{u.oQue}</b>. {u.texto}
      </p>
      {doProduto && (
        <>
          <Marcar legenda="Por quê" nome={`${id}-porque`} valor={porque} opcoes={PORQUES} aoMudar={setPorque} />
          <Marca id={`${id}-pausar`} marcada={pausar} aoMudar={setPausar}>
            Pausar de novo: {u.oQue}
          </Marca>
        </>
      )}
      <Dica>{u.naoEraPara ? 'Já é o segundo em 30 dias. Esta autorização para agora, e só volta com o PIN.' : 'No segundo em 30 dias, esta autorização para sozinha.'}</Dica>
    </Quadro>
  );
}

function AgoraNao({ item, aoFeito, aoReler, aoFechar, voltarPara }: Fim & { item: QuePede }) {
  const id = useId();
  const [quando, setQuando] = useState<'depois' | 'nunca' | null>(null);
  const d = useDecisao({ aoReler });
  // Em quantos dias ele oferece de novo é um ajuste da empresa.
  const { l, carregar } = useLeitura(apiAutorizacoes.ajustes, 0, 'Não consegui ler o seu ajuste agora.');
  const dias = l.tipo === 'ok' ? l.v.valores.agoraNao : null;
  const opcoes = [
    // Sem loja, é a frase do boleto por foto: dizer "agora não" não encurta nem estica o prazo de quem já o usava.
    ...(dias ? [{ v: 'depois' as const, rotulo: `Em ${dias} dias`, apoio: item.loja ? 'Até lá, ele continua perguntando toda vez.' : 'O que vale hoje não muda com isto.' }] : []),
    { v: 'nunca' as const, rotulo: 'Não ofereça mais esta', apoio: 'Se quiser, você dá em "Dar uma autorização".' },
  ];
  return (
    <Quadro
      titulo="Agora não" botao="Guardar" pronto={!!quando} d={d} aoFechar={aoFechar} voltarPara={voltarPara}
      aoMandar={() =>
        quando && void d.mandar(() => apiAutorizacoes.agoraNao({ de: 'mister', tipo: item.tipo, loja: item.loja?.id, quando }), (r) => aoFeito(r.texto), 'Não consegui guardar agora.')
      }
    >
      <p className="break-words font-semibold">{item.nome}</p>
      {l.tipo === 'lendo' ? <SkeletonList rows={1} /> : l.tipo === 'erro' ? <Falhou msg={l.msg} tentar={carregar} /> : <Marcar legenda="Quando oferecer de novo" nome={`${id}-quando`} valor={quando} opcoes={opcoes} aoMudar={setQuando} />}
    </Quadro>
  );
}

function NegarOPedido({ item, aoFeito, aoReler, aoFechar, voltarPara }: Fim & { item: QuePede }) {
  const d = useDecisao({ aoReler });
  return (
    <Quadro
      titulo="Agora não" botao="Agora não" d={d} aoFechar={aoFechar} voltarPara={voltarPara}
      aoMandar={() => item.loja && void d.mandar(() => apiAutorizacoes.agoraNao({ de: 'gerente', tipo: item.tipo, loja: item.loja!.id, quando: 'depois' }), (r) => aoFeito(r.texto), 'Não consegui guardar agora.')}
    >
      <p className="break-words font-semibold">{item.nome}</p>
      <p className="break-words">{item.texto}</p>
      <Dica>O pedido sai daqui, e ele continua perguntando toda vez. O gerente pode pedir de novo.</Dica>
    </Quadro>
  );
}

function Pedir({ opcoes, tipo: deInicio, aoFeito, aoReler, aoFechar, voltarPara }: Fim & { opcoes: OQueDaParaPedir[]; tipo?: TipoDeAutorizacao }) {
  const id = useId();
  const [tipo, setTipo] = useState<TipoDeAutorizacao | undefined>(opcoes.find((o) => o.tipo === deInicio)?.tipo ?? opcoes[0]?.tipo);
  const [porque, setPorque] = useState('');
  const lojas = opcoes.find((o) => o.tipo === tipo)?.lojas ?? [];
  const [escolhida, setEscolhida] = useState('');
  const loja = lojas.find((l) => l.id === escolhida) ?? lojas[0];
  const d = useDecisao({ aoReler });
  return (
    <Quadro
      titulo="Pedir uma autorização" botao="Pedir" pronto={!!tipo && !!loja} d={d} aoFechar={aoFechar} voltarPara={voltarPara} focoNoCampo
      aoMandar={() => tipo && loja && void d.mandar(() => apiAutorizacoes.pedir({ tipo, loja: loja.id, porque }), (r) => aoFeito(r.texto), 'Não consegui pedir agora.')}
    >
      {tipo && <Escolher id={`${id}-tipo`} rotulo="O quê" valor={tipo} opcoes={opcoes.map((o) => ({ v: o.tipo, rotulo: o.nome }))} aoMudar={setTipo} foco />}
      {lojas.length > 1 && loja && <Escolher id={`${id}-loja`} rotulo="Onde" valor={loja.id} opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} aoMudar={setEscolhida} />}
      <Texto rotulo="Por quê (opcional)" valor={porque} aoMudar={setPorque} />
      <Dica>{loja ? `Só para ${loja.nome}. ` : ''}Quem assina é o presidente, com o PIN.</Dica>
    </Quadro>
  );
}
